# Track rater

A phone page for rating the song playing in YouTube Music.

- You play music in YouTube Music as normal.
- Pano Scrobbler (Android) sends what's playing to ListenBrainz.
- This page asks ListenBrainz what's playing every 15 seconds (public API, no key).
- You score the song 1–5, say if it fits the playlist, and add reasons or a note.
- Ratings save to a private GitHub gist (`ratings.json`) and a copy stays on the phone.

## Files

- `index.html`, `style.css`, `app.js`: the page. Static, no build step.
- Playlists are read live from the YouTube Data API (read-only Google sign-in) and cached on the phone
  for an hour. No playlist data is kept in this repo or the gist.

## Setup on the phone

1. Free ListenBrainz account at listenbrainz.org.
2. Pano Scrobbler: sign in to ListenBrainz, limit it to YouTube Music, exclude it from battery saving.
3. GitHub fine-grained token with only "Gists: read and write".
4. Google Cloud (one-off): new project, enable "YouTube Data API v3", OAuth consent screen
   (External, Testing, add yourself as a test user), then an OAuth client ID of type Web application
   with the site's address (e.g. `https://<you>.github.io`) as an authorised JavaScript origin.
5. Open the page, then Setup: enter the ListenBrainz username, the Google client ID and the token.
   Leave Gist ID blank to create one. Tap Connect YouTube.

## Rating record

`{key, artist, title, album, videoId, playlist, score 1-5, fit: fits|wrong|null, better, reasons[], note, playedAt, ratedAt, updatedAt}`

Playlist-level ratings: `{playlist, score, note, updatedAt}`.
