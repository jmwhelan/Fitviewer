FROM node:8.16.2@sha256:850590ec023ab8579c059460f245f62f9fdd8a49eb9d5edbd2ec7fa956885ca5 AS node8
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64
COPY --from=node8 /usr/local/bin/node /usr/local/bin/node
COPY --from=node8 /usr/lib/x86_64-linux-gnu/libstdc++.so.6 /usr/local/lib/libstdc++.so.6
COPY --from=node8 /lib/x86_64-linux-gnu/libgcc_s.so.1 /usr/local/lib/libgcc_s.so.1
ENV LD_LIBRARY_PATH=/usr/local/lib
RUN node --version && python3 --version
USER 10001:10001
