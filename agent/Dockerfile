# portalgoo-agent for container hosts. Build from the repo root after ./agent/build.sh:
#   docker build -f agent/Dockerfile -t portalgoo-agent agent
# Run with the host's /proc, /sys and Docker socket read-only:
#   docker run -d --name portalgoo-agent --restart unless-stopped --pid host --network host \
#     -v /proc:/host/proc:ro -v /sys:/host/sys:ro -v /etc/os-release:/host/etc/os-release:ro \
#     -v /var/run/docker.sock:/var/run/docker.sock:ro -v /:/rootfs:ro \
#     -e PORTALGOO_AGENT_SERVER=https://portalgoo.example.home -e PORTALGOO_AGENT_TOKEN=hgr_ag_... ghcr.io/kurtisdunn/portalgoo-agent
FROM scratch
# Set by BuildKit for each platform. No default here: it would win over that, and put the amd64 agent in every image.
ARG TARGETARCH
ARG VERSION=dev
LABEL org.opencontainers.image.title="Portalgoo agent" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.source="https://github.com/kurtisdunn/portalgoo" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
COPY bin/portalgoo-agent-linux-${TARGETARCH} /portalgoo-agent
COPY packaging/config.example.yaml /etc/portalgoo-agent.yaml
COPY --from=alpine:3.20 /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV HOST_PROC=/host/proc HOST_SYS=/host/sys HOST_ETC=/host/etc HOST_ROOT=/rootfs
USER 0
ENTRYPOINT ["/portalgoo-agent"]
