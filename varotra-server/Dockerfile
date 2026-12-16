# VAROTRA serveur central — image de production (Phase 12).
# Multi-étage : compilation Rust dans une image de build, runtime minimal
# non-root. Les migrations sqlx::migrate! sont EMBARQUÉES dans le binaire —
# le conteneur applique le schéma au démarrage, aucune étape manuelle.

# ---------- Étage 1 : build ----------
FROM rust:1-bookworm AS build
WORKDIR /build

# Cache des dépendances : manifestes d'abord, sources ensuite.
COPY Cargo.toml Cargo.lock ./
COPY varotra-money ./varotra-money
COPY varotra-core ./varotra-core
COPY varotra-server ./varotra-server
COPY src-tauri ./src-tauri
COPY database ./database
COPY tools ./tools

# Dépendances seul d'abord (couche réutilisée tant que Cargo.lock ne change pas).
RUN cargo fetch

RUN cargo build --release -p varotra-server && \
    cp target/release/varotra-server /out-varotra-server

# ---------- Étage 2 : runtime ----------
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/*

# Utilisateur applicatif non-root ; données uniquement en lecture/écriture
# des répertoires montés.
RUN useradd --system --home /app --shell /usr/sbin/nologin varotra
WORKDIR /app
COPY --from=build /out-varotra-server /app/varotra-server

USER varotra
EXPOSE 8080

# Le healthcheck Docker vérifie PostgreSQL. Render utilise /health/ready.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD /app/varotra-server --healthcheck || exit 1

# Render injecte PORT au démarrage. Le serveur utilise aussi 8080 en local.
ENV VAROTRA_BIND_ADDR=
ENTRYPOINT ["/app/varotra-server"]
