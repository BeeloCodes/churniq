FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY churniq/ ./churniq/
COPY web/ ./web/
RUN mkdir /data && chown 10001:10001 /data && chmod 700 /data
ENV PYTHONDONTWRITEBYTECODE=1
USER 10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "churniq.api:app", "--host", "0.0.0.0", "--port", "8000"]
