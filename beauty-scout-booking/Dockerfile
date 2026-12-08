FROM python:3.13-slim
WORKDIR /app
COPY server.py .
COPY site ./site
USER 65532:65532
EXPOSE 8080
CMD ["python", "-B", "server.py"]
