"""Discover public video posts using Instaloader; no session or media downloads."""
import json
import instaloader

loader = instaloader.Instaloader(
    quiet=True, max_connection_attempts=1, request_timeout=15
)
profile = instaloader.Profile.from_username(loader.context, "moniverso7")
videos = []
for post in profile.get_posts():
    if post.is_video:
        videos.append({
            "id": post.shortcode,
            "url": f"https://www.instagram.com/moniverso7/reel/{post.shortcode}/",
        })
print(json.dumps(videos, ensure_ascii=True))
