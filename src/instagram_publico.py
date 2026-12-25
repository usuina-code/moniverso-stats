"""Discover public video posts using Instaloader; no session or media downloads."""
import argparse
import json
import re
import instaloader

parser = argparse.ArgumentParser()
parser.add_argument("account")
args = parser.parse_args()
if not re.fullmatch(r"[A-Za-z0-9._]+", args.account):
    parser.error("Nombre de cuenta no válido")

loader = instaloader.Instaloader(
    quiet=True, max_connection_attempts=1, request_timeout=15
)
profile = instaloader.Profile.from_username(loader.context, args.account)
videos = []
for post in profile.get_posts():
    if post.is_video:
        caption = post.caption or ""
        if args.account == "usuinaflor" and not re.search(r"\b(?:Kra|Juan\s+de\s+la\s+tinaja)\b", caption, re.IGNORECASE):
            continue
        videos.append({
            "id": post.shortcode,
            "url": f"https://www.instagram.com/{profile.username}/reel/{post.shortcode}/",
            "titulo": caption,
            "publicado": post.date_utc.date().isoformat(),
        })
print(json.dumps(videos, ensure_ascii=True))
