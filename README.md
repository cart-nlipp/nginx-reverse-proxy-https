# Nginx Reverse Proxy with HTTPS

A Node.js (Express) app running in Docker and hidden behind an Nginx reverse proxy. Nginx is the only service exposed to the outside. It redirects HTTP to HTTPS, serves a static page, and forwards `/api/` requests to the app. The whole stack starts with one command.

## Features

- Reverse proxy: Nginx routes `/` to a static page and `/api/` to the Node.js app
- HTTPS with a TLS certificate, and an automatic redirect from HTTP (port 80) to HTTPS (port 443)
- The app is not published to the host. It is reachable only through Nginx
- Forwarded headers (`Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`) so the app can see the real client
- One-command setup with Docker Compose
- A private key that never enters Git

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
   |  proxy_pass  /api/
   v
+---------------------------+
|  Node.js app (port 3000)  |   internal Docker network only
+---------------------------+
```

| Request | Handled by |
|---|---|
| `http://localhost/` | Nginx, 301 redirect to HTTPS |
| `https://localhost/` | Nginx, static page |
| `https://localhost/api/health` | Nginx, proxied to the app |
| `http://localhost:3000` | Not reachable from the host |

## Tech stack

Nginx, Node.js 20 (Express), Docker, Docker Compose, OpenSSL (self-signed TLS certificate)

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
├── docker-compose.yml
├── .gitignore
└── README.md
```

## Prerequisites

- Docker Desktop (or Docker Engine with Compose v2), running
- OpenSSL (included with Git for Windows, and available on most Linux and macOS systems)
- Free ports 80 and 443 on your machine

Tested with Docker 29.4.0, Docker Compose v5.1.1, `nginx:alpine` (Nginx 1.31) and `node:20-alpine`, on Windows with Docker Desktop running Linux containers.

## Quick start

1. Clone the repository:

```bash
git clone https://github.com/cart-nlipp/nginx-reverse-proxy-https
cd nginx-reverse-proxy-https
```

2. Generate a self-signed certificate. It is not stored in Git, so each person generates their own. In Git Bash on Windows, keep the `MSYS_NO_PATHCONV=1` prefix, which stops the shell from rewriting `/CN=localhost` as a Windows path. On Linux and macOS it does no harm.

```bash
mkdir nginx/certs
MSYS_NO_PATHCONV=1 openssl req -x509 -nodes -days 365 -newkey rsa:2048 -keyout nginx/certs/selfsigned.key -out nginx/certs/selfsigned.crt -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost"
```

3. Start the stack:

```bash
docker compose up -d --build
docker compose ps
```

Both `app` and `nginx` should show `Up`.

4. Stop it when you are done:

```bash
docker compose down
```

## Test it

```bash
# 1. HTTP is redirected to HTTPS
curl -i http://localhost/

# 2. The API answers over HTTPS (-k accepts the self-signed certificate)
curl -ik https://localhost/api/health

# 3. The app is hidden: this should FAIL
curl -i http://localhost:3000/api/health
```

Expected results:

1. `301 Moved Permanently` with `Location: https://localhost/`
2. `200 OK`, a `Server: nginx` header, and `{"status":"ok"}`
3. `Failed to connect to localhost port 3000`

Without `-k`, curl refuses the connection with a certificate error (`SEC_E_UNTRUSTED_ROOT` on Windows). That is expected, because the certificate is signed by me and not by a trusted authority. In a browser, open `https://localhost`, choose **Advanced**, then **Proceed to localhost**.

## How it works

- **`docker-compose.yml`** starts two services. The `app` service uses `expose`, which opens port 3000 only inside Docker's private network. The `nginx` service uses `ports`, which publishes 80 and 443 to the host. This difference is what hides the app.
- **`nginx/nginx.conf`** has two `server` blocks. The first listens on port 80 and returns a `301` redirect to HTTPS. The second listens on 443 with `ssl`, serves static files from `/`, and uses `proxy_pass http://app:3000` for `/api/`. The name `app` resolves through Docker's internal DNS.
- **`app/Dockerfile`** copies `package*.json` and runs `npm install` before copying the source code. Docker caches each step, so a code-only change skips the slow install.
- **`.gitignore`** excludes `node_modules` and `nginx/certs/`, so the private key never reaches GitHub.

## Troubleshooting

### 502 Bad Gateway (a failure I caused on purpose)

I stopped the app with `docker compose stop app`. Nginx kept running and returned `502 Bad Gateway`. The Nginx logs showed the cause:

```
connect() failed (113: Host is unreachable) while connecting to upstream, upstream: "http://172.19.0.2:3000/api/health"
```

Nginx was healthy but could not reach the app. `docker compose start app` fixed it, and Nginx did not need a restart. If it still returns 502 after the app is back, run `docker compose restart nginx`. Nginx resolves the app's address at startup, so a changed address needs a reload.

### Other problems I ran into

| Symptom | Cause | Fix |
|---|---|---|
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Docker Desktop was not running. `docker --version` works even then | Start Docker Desktop, wait until it is ready, check with `docker info` |
| `port is already allocated` or the app answers on port 3000 | A leftover container from `docker run -p 3000:3000` was still publishing the port | `docker ps`, then `docker stop <id>` and `docker rm <id>` |
| `docker build` fails, then `pull access denied for myapp` | The Dockerfile was missing, so no image was built. The second error is only a side effect | Check with `ls -a app`, and read the first error, not the last |
| Nginx exits at start | A typo in `nginx.conf` (a missing `;` or `}`) | `docker compose logs nginx` |
| `nginx.conf` not found | The file was created inside `nginx/html` by mistake | Move it with `mv nginx/html/nginx.conf nginx/nginx.conf` |

## What I learned

- `docker --version` working does not mean Docker is running. The engine behind it has to be up, and `docker info` is the real check.
- Read the response headers to see who answered. A reply with no `Server: nginx` header showed that something other than Nginx was answering on port 3000, and that led me to the leftover container.
- `expose` and `ports` are different. `expose` keeps a service inside Docker's network, and `ports` publishes it to the host.
- When something fails, read the first error. The final "pull access denied" message hid the real cause, a missing Dockerfile.
- A 502 means the proxy is alive but its upstream is not. The Nginx error log names the exact address it could not reach.
- Private keys belong in `.gitignore`, and the README documents how to generate them.

## Limitations and next steps

- The certificate is self-signed, so browsers show a warning. A public deployment would use a trusted certificate, for example from Let's Encrypt.
- The stack runs locally only and is not deployed to a server.
- There are no automated tests or CI pipeline for this project yet.
- Possible next steps: a custom local domain, Nginx rate limiting and security headers, and deployment to a cloud Linux server.