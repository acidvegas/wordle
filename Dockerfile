# wordle - Developed by acidvegas in Python (https://github.com/acidvegas)
# Dockerfile

# Pinned by digest so every build starts from the same image. To update: docker pull python:3.12-alpine, then copy the digest it prints
FROM python:3.12-alpine@sha256:3ed2b2d6f92e4b4fce1ae0ea0e6759f05799626387ec288962e947565ab7d3dc

WORKDIR /app

COPY requirements.txt .

# zope.interface (a gevent dependency) has no musl wheel, so build its pure-python version
RUN PURE_PYTHON=1 python3 -m pip install --no-cache-dir --only-binary :all: --no-binary zope.interface -r requirements.txt && rm requirements.txt

COPY wordle/ .

ENV WORDLE_DATA_DIR=/data
ENV PYTHONUNBUFFERED=1
# Run as an unprivileged user that owns only the data directory
RUN adduser -D -u 10107 app && mkdir -p /data && chown app:app /data

EXPOSE 20004

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:20004/healthz || exit 1

USER app

# Captchas live in process memory, so run a single gevent worker
CMD ["gunicorn", "--worker-class", "gevent", "--workers", "1", "--worker-connections", "1000", "--graceful-timeout", "5", "--bind", "0.0.0.0:20004", "app:app"]
