FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim
WORKDIR /app

COPY TASK_SOURCES.md ./TASK_SOURCES.md
COPY services/news-pipeline/pyproject.toml services/news-pipeline/uv.lock ./services/news-pipeline/

RUN uv sync --project services/news-pipeline --frozen --no-dev

COPY services/news-pipeline ./services/news-pipeline

WORKDIR /app/services/news-pipeline
CMD ["uv", "run", "--no-sync", "python", "run_loop.py"]
