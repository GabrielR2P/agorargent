# AgoraRgent

Application de gestion — backend FastAPI + frontend Electron.

## Structure

```
AGORARGENT/
├── backend/
│   ├── main.py          # Point d'entrée FastAPI
│   ├── database.py      # Connexion Supabase
│   ├── auth.py          # JWT + hachage de mots de passe
│   ├── routers/         # Routes API
│   ├── models/          # Schémas Pydantic
│   └── services/        # Export PDF/Excel
├── frontend/
│   ├── main.js          # Processus principal Electron
│   ├── preload.js       # Bridge contextIsolation
│   ├── package.json
│   └── renderer/        # UI (HTML/CSS/JS)
├── .env                 # Clés Supabase (ne pas commiter)
├── requirements.txt
└── README.md
```

## Prérequis

- Python 3.11+
- Node.js 18+
- Un projet [Supabase](https://supabase.com) créé

## Installation

### 1. Cloner et configurer l'environnement

```bash
git clone <repo>
cd AGORARGENT
```

### 2. Remplir le fichier `.env`

```
SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
SUPABASE_KEY=your-anon-key
SUPABASE_SERVICE_KEY=your-service-role-key
SECRET_KEY=une-chaine-aleatoire-longue
```

### 3. Backend (FastAPI)

```bash
# Créer un environnement virtuel
python -m venv venv
venv\Scripts\activate        # Windows
# source venv/bin/activate   # macOS/Linux

# Installer les dépendances
pip install -r requirements.txt

# Lancer le serveur
uvicorn backend.main:app --reload --port 8000
```

L'API est disponible sur `http://127.0.0.1:8000`  
Documentation Swagger : `http://127.0.0.1:8000/docs`

### 4. Frontend (Electron)

Dans un second terminal :

```bash
cd frontend
npm install
npm start
```

## Développement

- Les routes API sont dans `backend/routers/`
- Les modèles de données dans `backend/models/`
- L'export PDF/Excel dans `backend/services/export.py`
- Les pages de l'interface dans `frontend/renderer/`

## Notes de sécurité

- Ne jamais commiter le fichier `.env`
- Ajouter `.env` à `.gitignore`
- Utiliser `SUPABASE_SERVICE_KEY` uniquement côté serveur
