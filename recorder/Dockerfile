# The recorder image (#127, ADR-0008): the official Zoom Linux app in a webtop desktop, ffmpeg, and the agent. Versions
# pinned as in the #125 test kit. CI builds it and pushes it to GHCR; the recorder VM pulls it on start (recorder.service).
FROM lscr.io/linuxserver/webtop:ubuntu-xfce-14282511-ls17

# Ubuntu 26.04 versions in the base image on 2026-12-20. curl and jq come with the base image.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg=7:8.0.1-3ubuntu2 \
      imagemagick=8:7.1.2.18+dfsg1-1 \
      tesseract-ocr=5.5.0-1build1 \
      tesseract-ocr-eng=1:4.1.0-2build1 \
      wmctrl=1.07+git20240228.1105759-1build1 \
      xdotool=1:3.20160805.1-5.1build1 \
      pulseaudio-utils=1:17.0+dfsg1-2ubuntu4 \
      x11-utils=7.7+7build1 \
    && rm -rf /var/lib/apt/lists/*

# Zoom's own download URL for this version. The checksum fails the build if any other file is served.
ARG ZOOM_URL=https://zoom.us/client/7.2.5.6661/zoom_amd64.deb
RUN curl -fsSL --retry 5 -o /tmp/zoom_amd64.deb "$ZOOM_URL" \
    && echo "5cd7b9f1e6dc7226a44193df23d0664790496e8267f26152b0cbbd5888025444  /tmp/zoom_amd64.deb" | sha256sum -c - \
    && apt-get update && apt-get install -y --no-install-recommends /tmp/zoom_amd64.deb \
    && rm -rf /tmp/zoom_amd64.deb /var/lib/apt/lists/*

# Fixed 1920x1080 desktop (D11 as changed 2026-12-20).
ENV SELKIES_MANUAL_WIDTH=1920 SELKIES_MANUAL_HEIGHT=1080 SELKIES_IS_MANUAL_RESOLUTION_MODE=true
# Where Selkies puts the X cookie and the PulseAudio socket, so the agent's desktop commands reach both.
ENV XAUTHORITY=/config/.XDG/Xauthority XDG_RUNTIME_DIR=/config/.XDG

COPY zoomus.conf /defaults/zoomus.conf
COPY 40-no-sudo /custom-cont-init.d/40-no-sudo
COPY 50-zoom-settings /custom-cont-init.d/50-zoom-settings
COPY svc-recorder /custom-services.d/svc-recorder
COPY agent.sh lib.sh share-area.sh /opt/recorder/
# The desktop user (Zoom) must not reach root, which holds the recorder token: see 40-no-sudo, run again on every start.
RUN /custom-cont-init.d/40-no-sudo && /opt/recorder/agent.sh --self-check
