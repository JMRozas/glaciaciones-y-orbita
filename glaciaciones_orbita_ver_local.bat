@echo off
rem Abre la web de Casquetes y orbita en el navegador con un servidor local (Ctrl+C para cerrarlo)
cd /d "%~dp0"
start "" http://localhost:8000/
python -m http.server 8000
