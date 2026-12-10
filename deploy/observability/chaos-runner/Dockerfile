FROM wom-tools:dev
# The privileged API credentials and chart only meet in a disposable runner.
RUN test "$(uname -m)" = x86_64 \
 && curl -fsSL https://get.helm.sh/helm-v3.19.0-linux-amd64.tar.gz -o /tmp/helm.tgz \
 && echo 'a7f81ce08007091b86d8bd696eb4d86b8d0f2e1b9f6c714be62f82f96a594496  /tmp/helm.tgz' | sha256sum -c - \
 && tar -xzf /tmp/helm.tgz -C /tmp linux-amd64/helm \
 && mv /tmp/linux-amd64/helm /usr/local/bin/helm && rm /tmp/helm.tgz \
 && curl -fsSL https://charts.chaos-mesh.org/chaos-mesh-2.8.9.tgz -o /opt/chaos.tgz \
 && echo 'b40bc7398bfdba48f7ba958c460aa3e82807abadf00b0c9f2fc38a0c82d64c0c  /opt/chaos.tgz' | sha256sum -c -
COPY --chmod=0555 install-chaos /usr/local/bin/install-chaos
