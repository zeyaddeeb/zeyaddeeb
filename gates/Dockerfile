FROM rust:bookworm AS chef

RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    clang \
    libclang-dev \
    && rm -rf /var/lib/apt/lists/*

RUN cargo install cargo-chef --locked

WORKDIR /app

FROM chef AS planner

COPY . .

RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS builder

COPY --from=planner /app/recipe.json recipe.json

RUN cargo chef cook --release --locked --bin gates --recipe-path recipe.json

COPY . .

RUN cargo build --locked --release --bin gates

FROM debian:bookworm-slim AS base

WORKDIR /app

COPY --from=builder /app/target/release/gates gates

ENV GATES_DATA=/data
ENV GATES_BIND=0.0.0.0

RUN groupadd --gid 1000 app && useradd --uid 1000 --gid 1000 --create-home app
USER 1000:1000

EXPOSE 3009

CMD ["./gates"]
