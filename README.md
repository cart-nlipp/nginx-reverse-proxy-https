# Nginx Reverse Proxy with HTTPS and Load Balancing

A Node.js (Express) app running in Docker behind an Nginx reverse proxy. Nginx is the only service exposed to the outside. It redirects HTTP to HTTPS, serves a static page, and shares `/api/` requests between three copies of the app. The whole stack starts with one command once the certificate is generated.

## Features

- Reverse proxy: Nginx serves a static page on `/` and forwards `/api/` to the Node.js app
- HTTPS with a self-signed TLS certificate, and an automatic redirect from HTTP (80) to HTTPS (443)
- Three app replicas, with requests shared between them by Nginx (round robin)
- Health check on the app, and Nginx waits for the app to be healthy at startup
- Restart policy (`unless-stopped`) on both services
- The app runs as a non-root user (`node`)
- The app is not published to the host
- Forwarded headers (`Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`) pass client details to the app
- The private key is excluded from Git

## Architecture

```
Browser
   |
   |  HTTP :80  -> 301 redirect to HTTPS
   |  HTTPS :443
   v
+---------------------------+
|  Nginx (nginx:alpine)     |   serves /  (static page)
|  TLS termination          |
+---------------------------+
   |  proxy_pass /api/  (round robin)
   +-------------+-------------+
   v             v             v
 app-1         app-2         app-3      (port 3000, internal Docker network only)
```

| Request | Handled by |
|---|---|
| `http://localhost/` | Nginx, 301 redirect to HTTPS |
| `https://localhost/` | Nginx, static page |
| `https://localhost/api/health` | One of the app replicas |
| `https://localhost/api/hello` | One of the app replicas |
| `https://localhost/api/whoami` | One of the app replicas, which replies with its container hostname |
| `http://localhost:3000` | Not reachable from the host |

## Tech stack

Nginx, Node.js 20 (Express), Docker, Docker Compose, OpenSSL

## Project structure

```
.
├── app/
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── package.json
│   ├── package-lock.json
│   └── server.js
├── nginx/
│   ├── nginx.conf
│   ├── html/
│   │   └── index.html
│   └── certs/            (generated locally, not committed)
├── images/
│   └── round-robin.png
├── docker-compose.yml
├── .gitignore
└── README.md
```

## Prerequisites

- Docker Desktop (or Docker Engine with Compose v2), running
- OpenSSL (included with Git for Windows)
- Free ports 80 and 443

Tested with Docker 29.4.0 and Docker Compose v5.1.1 on Windows with Docker Desktop.

## Quick start

1. Clone the repository:

```bash
git clone https://github.com/cart-nlipp/nginx-reverse-proxy-https
cd nginx-reverse-proxy-https
```

2. Generate a self-signed certificate. In Git Bash on Windows, the `MSYS_NO_PATHCONV=1` prefix stops the shell from rewriting `/CN=localhost` as a path.

```bash
mkdir nginx/certs
MSYS_NO_PATHCONV=1 openssl req -x509 -nodes -days 365 -newkey rsa:2048 -keyout nginx/certs/selfsigned.key -out nginx/certs/selfsigned.crt -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
```

3. Start the stack:

```bash
docker compose up -d --build
docker compose ps
```

You should see three `app` containers marked `(healthy)` and one `nginx` container `Up`.

4. Stop it when you are done:

```bash
docker compose down
```

## Test it

```bash
# HTTP is redirected to HTTPS
curl -i http://localhost/

# The API answers over HTTPS (-k accepts the self-signed certificate)
curl -ik https://localhost/api/health

# The app is hidden: this should fail
curl -i http://localhost:3000/api/health
```

## Load balancing

```bash
for i in 1 2 3 4 5 6 7 8 9; do curl -sk https://localhost/api/whoami; echo; done
```

The replies rotate between the three containers:

![Round robin result](images/round-robin.png)

I also stopped one replica and sent six requests. All six were answered by the other two:

```bash
docker stop nginx-reverse-proxy-https-app-1
for i in 1 2 3 4 5 6; do curl -sk https://localhost/api/whoami; echo; done
docker start nginx-reverse-proxy-https-app-1
```

## How it works

- **`docker-compose.yml`** runs the `app` service with three replicas and one `nginx` service. `expose` keeps port 3000 inside Docker's network, while `ports` publishes 80 and 443 to the host.
- **Health check:** every 10 seconds Docker calls `/api/health` inside each app container. After three failures in a row the container is marked unhealthy. This label alone does not restart it.
- **`nginx/nginx.conf`** redirects port 80 to HTTPS. On 443 it serves static files from `/` and uses `proxy_pass http://app:3000` for `/api/`. Docker's internal DNS resolves `app` to the replicas. Nginx looks the name up at startup, so restart it after the containers are recreated or scaled.
- **`app/Dockerfile`** copies `package*.json` and runs `npm ci` before copying the source, so Docker can cache the install step. It then switches to the `node` user.
- **`.gitignore`** excludes `node_modules` and `nginx/certs/`.

## Troubleshooting

### 502 Bad Gateway (a failure I caused on purpose)

When the project had a single app container, I stopped it with `docker compose stop app`. Nginx kept running and returned `502 Bad Gateway`:

```
connect() failed (113: Host is unreachable) while connecting to upstream, upstream: "http://172.19.0.2:3000/api/health"
```

`docker compose start app` fixed it. If a 502 remains after the app is back, run `docker compose restart nginx`.

### Other problems I ran into

| Symptom | Cause | Fix |
|---|---|---|
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Docker Desktop was not running | Start Docker Desktop and check with `docker info` |
| `port is already allocated`, or the app answers on port 3000 | A leftover container was still publishing the port | `docker ps`, then `docker stop <id>` and `docker rm <id>` |
| `docker build` fails, then `pull access denied for myapp` | The Dockerfile was missing, so no image was built | Check with `ls -a app` and read the first error |
| Nginx exits at start | A typo in `nginx.conf` | `docker compose logs nginx` |
| `nginx.conf` not found | The file was created inside `nginx/html` by mistake | `mv nginx/html/nginx.conf nginx/nginx.conf` |

## What I learned

- `docker --version` working does not mean the Docker engine is running.
- Response headers help show who answered a request.
- `expose` and `ports` are different.
- Read the first error, not only the last.
- A 502 means the proxy is alive but could not get a valid response from the app.
- "Up" means a container is running. "Healthy" means it is passing its health check.
- Private keys belong in `.gitignore`.

## Limitations and next steps

- The certificate is self-signed, so browsers show a warning.
- The stack runs locally only.
- There is a single Nginx container, so it is a single point of failure.
- There are no automated tests or CI pipeline yet.
- Possible next steps: upgrade from Node.js 20 (past end of life), rate limiting, security headers, CI, and deployment to a cloud server.