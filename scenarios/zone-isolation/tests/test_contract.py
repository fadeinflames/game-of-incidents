import ast
import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PROFILE = ROOT.parents[1] / "deploy" / "observability" / "profiles" / "zone-isolation"


class ZoneIsolationContract(unittest.TestCase):
    def read(self, name):
        return (ROOT / name).read_text(encoding="utf-8")

    def test_api_source_is_self_contained_python(self):
        manifest = self.read("k8s/00-namespace.yaml")
        marker = "  app.py: |\n"
        source = manifest.split(marker, 1)[1].split("\n---\n", 1)[0]
        source = "\n".join(line[4:] if line.startswith("    ") else line for line in source.splitlines())
        tree = ast.parse(source)
        imports = [node for node in ast.walk(tree) if isinstance(node, (ast.Import, ast.ImportFrom))]
        modules = [alias.name.split(".", 1)[0] for node in imports if isinstance(node, ast.Import) for alias in node.names]
        modules += [node.module.split(".", 1)[0] for node in imports if isinstance(node, ast.ImportFrom) and node.module]
        self.assertTrue(set(modules) <= {"hashlib", "json", "os", "socket", "threading", "time", "datetime", "http", "urllib"})
        self.assertIn("/reports/latest", source)
        self.assertIn("report-store-west", source)
        self.assertIn("report-store-east", source)

    def test_workloads_are_small_stock_python_and_data_is_read_only(self):
        workloads = self.read("k8s/10-workloads.yaml")
        self.assertEqual(workloads.count("image: python:3.12-alpine"), 3)
        self.assertEqual(workloads.count("readOnly: true"), 6)
        self.assertIn("memory: 64Mi", workloads)
        self.assertIn("topology.kubernetes.io/zone: west", workloads)
        self.assertIn("topology.kubernetes.io/zone: east", workloads)

    def test_fault_is_a_real_partition_and_break_requires_failed_live_requests(self):
        breaker = self.read("break.sh")
        self.assertLess(breaker.index("checking clean report path"), breaker.index("kubectl apply -f -"))
        self.assertIn("action: partition", breaker)
        self.assertIn("direction: both", breaker)
        self.assertIn("AllInjected", breaker)
        self.assertIn('if [ "$injected" = true ]', breaker)
        self.assertIn('--since-time="$injected_at"', breaker)
        self.assertIn("app: report-store", breaker)
        self.assertIn("zone: west", breaker)
        self.assertIn("app: reports-api", breaker)
        self.assertIn('"result":"error","route":"report-store-west"', breaker)

    def test_player_can_only_patch_the_named_route_configmap(self):
        rbac = self.read("k8s/20-player-rbac.yaml")
        self.assertRegex(rbac, r"resources: \[pods/log\]\n    verbs: \[get\]")
        self.assertRegex(rbac, r"resources: \[configmaps\]\n    resourceNames: \[report-route\]\n    verbs: \[patch\]")
        self.assertNotIn("chaos-mesh.org", rbac)
        self.assertNotIn("pods/exec", rbac)
        self.assertNotIn("secrets", rbac)

    def test_check_fails_without_experiment_and_requires_intact_report_after_recovery(self):
        check = self.read("check.sh")
        self.assertIn("get networkchaos west-zone-partition", check)
        self.assertIn("report-store-east", check)
        self.assertIn("report-record", check)
        self.assertIn("live_load_recovered", check)
        self.assertNotIn("delete networkchaos", check)
        self.assertNotIn('[ "$passed" = true ]', check)
        self.assertIn("patch configmap report-route", self.read("solve.sh"))
        self.assertIn("length == 3 and all", self.read("solve.sh"))
        self.assertNotIn("delete networkchaos", self.read("solve.sh"))

    def test_observability_contract_and_profile_json(self):
        history = json.loads((PROFILE / "history.json").read_text(encoding="utf-8"))
        dashboard = json.loads((PROFILE / "dashboard.json").read_text(encoding="utf-8"))
        probe = (PROFILE / "probe.sh").read_text(encoding="utf-8")
        self.assertLessEqual(history["minutes"], 360)
        pre_fault = next(x for x in history["series"] if x["metric"] == "zone_report_requests_last_10" and x["labels"]["result"] == "served")
        fault_errors = next(x for x in history["series"] if x["metric"] == "zone_report_requests_last_10" and x["labels"]["result"] == "error")
        self.assertEqual(pre_fault["points"][1], [-17.75, 10])
        self.assertEqual(fault_errors["points"][2], [-17, 10])
        self.assertIn("wom_incident_healthy", [x["metric"] for x in history["series"]])
        self.assertEqual(history["route"]["metric"], "zone_report_route_east")
        self.assertIn('wom_incident_healthy', probe)
        self.assertIn("report_id", probe)
        self.assertIn("zone_report_requests_last_10", probe)
        self.assertNotIn("zone_report_requests_total", probe)
        self.assertIn("--timestamps", probe)
        self.assertNotIn("python", probe)
        self.assertIn('"uid": "incident"', json.dumps(dashboard))
        self.assertTrue(any(p.get("datasource", {}).get("uid") == "metrics" for p in dashboard["panels"]))
        self.assertTrue(any(p.get("datasource", {}).get("uid") == "logs" for p in dashboard["panels"]))


if __name__ == "__main__":
    unittest.main()
