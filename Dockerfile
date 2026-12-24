FROM node:22-bookworm-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 NODE_ENV=production PYTHON=python3 FBCHAT_STATE_DIR=/var/data XDG_CONFIG_HOME=/var/data/config FB_SESSION_FILE=/var/data/session.enc DAVID_DATA_DIR=/var/data/data DAVID_DATABASE_DIR=/var/data/database
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv python3-pip git ca-certificates build-essential curl && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://go.dev/dl/go1.26.12.linux-amd64.tar.gz -o /tmp/go.tgz && tar -C /usr/local -xzf /tmp/go.tgz && rm /tmp/go.tgz
ENV PATH="/usr/local/go/bin:$PATH"
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN pip install --no-cache-dir -r requirements.txt ./vendor/fbchat-v2
RUN git clone --depth 1 https://github.com/mautrix/meta.git vendor/fbchat-v2/bridge-e2ee/meta \
 && cd vendor/fbchat-v2/bridge-e2ee \
 && GOEXPERIMENT=jsonv2 go mod tidy \
 && GOEXPERIMENT=jsonv2 go build -mod=readonly -trimpath -ldflags='-s -w' -o /usr/local/bin/fbchat-bridge-e2ee .
ENV FBCHAT_E2EE_BIN=/usr/local/bin/fbchat-bridge-e2ee
EXPOSE 8080
CMD ["node", "index.js"]
