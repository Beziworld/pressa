# Podcasts and films

The plugin **Podcasty i filmy** makes a podcast from entries of your site.

## A podcast

1. Add it in the settings of the plugin: a name, a name for the address, a description, a square cover and the email of its owner.
2. Add an **Odcinek** and choose the recording, an MP3 or M4A file. Its length is read from the file. Files larger than 25 MB need a higher limit in **Settings → Media**.
3. Open the screen **Podcasty**. It says what the catalogues would refuse.
4. Submit the address of the feed in Spotify for Creators and in Apple Podcasts Connect.

Do not change the name in the address later: catalogues would lose the podcast.

## Moving a podcast here

Open **Podcasty**, find **Przenieś tu podcast** and give the address of the RSS feed. The name, description, cover and all episodes come with their recordings, dates, chapters and transcripts. Work goes on in the background. What could not be fetched is listed, and the same address given again brings only that.

- The old place must allow it: take off the lock of the podcast there first.
- Recordings must fit the limit in **Settings → Media**.
- Every episode keeps its mark (guid), so programs do not show it a second time.
- When all is here, set a 301 redirect from the old feed to the new one, and keep it for at least four weeks. The new feed already carries the tag `itunes:new-feed-url` that Apple asks for.

## Moving a podcast away

In the box of the podcast open **Przenieś do innego miejsca**. Take off the lock, give the address of the feed to the new place, and when the podcast is there paste its new address. The new feed is checked for your episodes first. From then on the old address sends programs to the new one. Keep the site on for at least four weeks more.

Private addresses of supporters stay here, because the new place does not know them.

## More about episodes

Episodes may have a season, a number, chapters, guests and a transcript. All of them go to the feed, also in the tags of Podcasting 2.0.

## Player

An episode goes on from the same place on the next page of the site. A browser may ask for a click first. **W osobnym oknie** opens a small window that never stops.

## Transcripts

Give the address and key of a speech service compatible with the API of OpenAI, or of your own server. Long MP3 files are sent in parts. The service hears the whole recording, so say that in your privacy policy. Read the text and correct it before you rely on it.

## Plays

A person counts once for an episode and a day on the clocks of the site. Programs that only look at the file, and bots, are left out. Neither addresses nor anything about listeners is stored. Spotify keeps its own copy of episodes, so listening there shows only in the Spotify panel.

## Episodes for supporters

Choose who may listen in the box **Who can read** of an episode. Its file is closed at once. The block **Kanał dla wspierających** gives each person an address of their own, which holds the episodes they have access to and stops working with the access.

When an address has leaked, its owner presses **Zmień adres** on the same page. You may also do it on the screen **Podcasty**, in **Prywatne adresy**. The old address stops at once.

## The feed under many questions

Programs ask for a feed every few minutes. It is written once and kept in memory until something on the site changes, and a program that already has the newest one gets a short answer.

## Films

With FFmpeg on the server, films from the library get copies of 1080, 720 and 480 lines and a picture of the first scene. Nothing is downloaded before somebody presses play. The player chooses a quality for the screen and the connection, and people may choose another. Subtitles are added in the film block, as WebVTT.
