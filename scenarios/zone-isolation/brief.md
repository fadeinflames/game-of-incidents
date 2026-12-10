# Одна зона молчит

Учебный сценарий с вымышленными сервисами и данными.

API отчётов отвечает ошибками. Дежурные проверки говорят, что процессы работают, но пользователи по-прежнему не могут открыть отчёт.

Нажми «Открыть Grafana» рядом с терминалом.

В namespace `zone-isolation` находятся `reports-api` и два хранилища. Начни с состояния подов, журналов запросов и конфигурации маршрута.

```sh
kubectl -n zone-isolation get pods,services,endpointslices
kubectl -n zone-isolation get configmap report-route -o yaml
kubectl -n zone-isolation logs -l app=reports-api --timestamps --tail=30
kubectl -n zone-isolation logs -l app=report-store --tail=20
```

Твоя задача — восстановить выдачу отчётов, не меняя их содержание. Для исправления доступны чтение состояния и логов, а также изменение только именованной ConfigMap маршрута. Проверь свежий запрос через API. Сетевой эксперимент должен остаться активным.
