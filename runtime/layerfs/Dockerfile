ARG BASE_IMAGE=ubuntu@sha256:a2d43bffc46670d7108bb3c0468c67c5557c4c92e83e1e34cbff1322ad1b94dc
FROM ${BASE_IMAGE} AS base
RUN echo 'camp:x:501:20:Camp:/tmp:/bin/sh' >> /etc/passwd && mkdir /workspaces
ENV LD_LIBRARY_PATH=/usr/local/lib/camp
ARG LAYERFS_COMMIT
LABEL camp.layerfs.commit="${LAYERFS_COMMIT}"

FROM base AS storage
COPY layerfs /opt/camp/layerfs/bin/layerfs
COPY layerfs-daemon /opt/camp/layerfs/bundle/linux-x86_64/layerfs-daemon
COPY LICENSE /opt/camp/layerfs/LICENSE
COPY storage-libs/ /usr/local/lib/camp/
COPY --chmod=4755 fusermount3 /usr/bin/fusermount3
COPY fuse3-copyright /usr/share/doc/fuse3/copyright
ENV LAYERFS_ROOT=/store LAYERFS_CALLER=camp
RUN echo user_allow_other > /etc/fuse.conf && mkdir /seed /store && /opt/camp/layerfs/bin/layerfs --version
LABEL camp.runtime=layerfs

FROM base AS command
COPY node /usr/local/bin/node
COPY command-libs/ /usr/local/lib/camp/
COPY pnpm/ /opt/camp/pnpm/
COPY --chmod=0555 pnpm.sh /usr/local/bin/pnpm
ENV COREPACK_ENABLE_NETWORK=0
ARG NODE_VERSION
ARG PNPM_VERSION
RUN chmod -R a+rX /opt/camp/pnpm && test "$(node --version)" = "v${NODE_VERSION}" && test "$(/usr/bin/setpriv --reuid=501 --regid=20 --clear-groups /usr/bin/env HOME=/tmp /usr/local/bin/pnpm --version)" = "${PNPM_VERSION}"
LABEL camp.runtime=command
