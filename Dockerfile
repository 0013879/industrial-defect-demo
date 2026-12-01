FROM python:3.13-slim
WORKDIR /app
RUN useradd --create-home demo
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY defect_system/ defect_system/
COPY static/ static/
COPY assets/ assets/
COPY model_config.json public_demo.py ./
COPY models/ models/
USER demo
CMD ["sh", "-c", "uvicorn public_demo:app --host 0.0.0.0 --port ${PORT:-8080} --lifespan off"]
