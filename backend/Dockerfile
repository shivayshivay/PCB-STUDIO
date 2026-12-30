FROM kicad/kicad:10.0
USER root
RUN apt-get update && apt-get install -y python3-venv && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY requirements.txt .
RUN python3 -m venv /venv && /venv/bin/pip install --no-cache-dir -r requirements.txt
COPY --chown=kicad:kicad . .
RUN chown kicad:kicad /srv
USER kicad
ENV KICAD_CLI=/usr/bin/kicad-cli
CMD ["sh", "-c", "/venv/bin/uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-10000}"]