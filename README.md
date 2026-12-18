# LinkedIn Studio (static web app)

The eleven `li-` skills from pedrambuilds/linkedin-agent-skill as a static site: no server, no build step to deploy.
It calls Google Gemini (free tier) straight from your browser with **your own key**, which is stored only in your
browser's localStorage and never in this repo.

## Host it on GitHub Pages
1. Create a new GitHub repo and upload everything in this folder (including `.nojekyll`).
2. Repo Settings > Pages > Source: "Deploy from a branch", branch `main`, folder `/ (root)`. Save.
3. Open `https://<your-username>.github.io/<repo-name>/`, click Settings, paste your Gemini key.

Voice profile and posted log live in your browser (per device). Nothing is posted to LinkedIn; you copy and paste.

## Updating the skills
Replace the `skills/` folder with a newer upstream copy and run `python3 build.py` to regenerate `skills.js`.
(`humanizer.js` is a port of `skills/li-human/humanizer.py`; `skills/` itself isn't needed to run the site.)

Free-tier Gemini has rate limits and may use prompts for training: don't paste confidential material.
