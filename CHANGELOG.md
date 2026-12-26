# Changelog

What each release changed, in the user's words rather than the committer's.

The section matching a release's version is published as that release's notes
and shown inside the app when it offers the update, so keep entries short and
concrete — a few lines, no internals. `scripts/release-notes.mjs` extracts
them; the release workflow fails early if the version being tagged has no
section here.

## 2.0.1 (prompt)

- A new Stage window builds a concert venue and lights it to your music. Open it from Stage in the Window menu, or Cmd+Shift+L. In 2.0.0 that menu item was missing, so the Stage could not be opened. Start from a built-in stage or build your own with lasers, moving heads, screens, strobes, CO2, flames, sparks, a mirror ball, pixel bars, PAR washes, a followspot, confetti and low fog.
- Play the lights yourself: four banks of 16 pads, each on a key. Choose who runs the show — Autopilot, Mix or Hands on — for all the lights or one kind at a time.
- Press R to record your cues for the song that's playing. They play again whenever that song comes back, and you can move and edit them on the timeline (press T). The Stage learns each song's sections as it plays, and Write AI cues turns the AI's show into cues you can edit.
- The Sound tab estimates what you'd hear anywhere in your venue, from where the speakers are and how they point, and lines up delay towers. It doesn't change what you hear from the app. While the Stage is open, the app checks Spotify more often so the lights follow a pause or a skip within a couple of seconds.

- In Settings, Visuals, each style now shows a small picture of what it draws, in your colours. Before, the style boxes were blank.
- Settings now asks which visualizer you are changing: the strip under the equalizer, or full screen. Each keeps its own style and motion. Resetting one is at the bottom of the page.
- The bottom of the Settings sidebar shows your version and a Check for updates button, on every page.
- The top bar is slimmer, and Settings now matches the app's colours instead of a cold blue-grey.

- One Tools button in the top bar now opens every tool: Listen, DJ, Stems and Visuals only. Press Cmd+K to search tools and settings together, or Cmd+1 to Cmd+4 to jump straight to a tool. The DJ is now a screen of its own under the top bar instead of a panel inside the library.
- Your input and output devices are one pill in the top bar. A capture error, a busy device or a disconnected one shows on the pill itself, without opening it.
- Settings is a sheet with categories, and every setting says what it does. Reset to defaults is in About.
- Tune and Expand sit on the visualizer strip when you point at it: Tune opens Settings at Visuals, Expand goes to visuals only.
- Tools you don't use can be hidden in Settings, Launcher. Listen and Visuals only always stay.
- Stems no longer has an Exit stems button: press Esc, or choose Listen in Tools.

- On the Stems screen, turning your Mac's volume down is now heard straight away, and the lanes, meters, spectrum and stage hold still when you change it. Before, every change was heard 3 to 4 seconds late, the same delay as the Stems sound, and then the screen jumped the opposite way. Turning it up still takes those few seconds, so the music already on its way can never come out louder than you set it.

- A stage beside the Stems spectrum shows each part as a cloud of dots, labelled with its name: across by stereo position, Left to Right, and up from low sounds at the bottom to high at the top. Mono parts are narrow columns; wide ones spread out. Muting a part or soloing another takes it off the stage.
- On a song without synced lyrics, the Stems screen no longer keeps empty room at the bottom for the lyric line. The panel takes that space. Room is still kept while lyrics are loading.
- The meters beside each part's name now use the same scale as its lane, so a quiet part no longer looks empty. A white tick holds the recent peak for a second, then falls back.
- The Stems meters, lanes and spectrum now look the same whatever the Mac's volume is set to. Before, they shrank as the volume went down: at half volume, everything read far lower than the music actually is. The new stage was built to ignore the Mac's volume setting from the start.

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Lyrics & display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems card in Tools and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Press Esc, or choose Listen in Tools, to bring the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. Its card in Tools is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems card waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ screen stops drawing and polling while you are on another screen.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- On the DJ screen, the player controls are tidied into one line under a full-width progress bar, with the like button beside the song title.

- On the DJ screen the player bar is gone, and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ screen fills the window under the top bar, with the visualizer along the bottom. Esc goes back to Listen.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills its screen and takes its colours from what's playing, like the rest of the app. Auto DJ keeps going when you leave the DJ screen, with a green dot on Tools to show it is on.


## 2.0.0 (prompt)

- A new Stage window builds a concert venue and lights it to your music. Open it with Stage in the app menu, or Cmd+Shift+L. Start from a built-in stage or build your own with lasers, moving heads, screens, strobes, CO2, flames, sparks, a mirror ball, pixel bars, PAR washes, a followspot, confetti and low fog.
- Play the lights yourself: four banks of 16 pads, each on a key. Choose who runs the show — Autopilot, Mix or Hands on — for all the lights or one kind at a time.
- Press R to record your cues for the song that's playing. They play again whenever that song comes back, and you can move and edit them on the timeline (press T). The Stage learns each song's sections as it plays, and Write AI cues turns the AI's show into cues you can edit.
- The Sound tab estimates what you'd hear anywhere in your venue, from where the speakers are and how they point, and lines up delay towers. It doesn't change what you hear from the app. While the Stage is open, the app checks Spotify more often so the lights follow a pause or a skip within a couple of seconds.

- In Settings, Visuals, each style now shows a small picture of what it draws, in your colours. Before, the style boxes were blank.
- Settings now asks which visualizer you are changing: the strip under the equalizer, or full screen. Each keeps its own style and motion. Resetting one is at the bottom of the page.
- The bottom of the Settings sidebar shows your version and a Check for updates button, on every page.
- The top bar is slimmer, and Settings now matches the app's colours instead of a cold blue-grey.

- One Tools button in the top bar now opens every tool: Listen, DJ, Stems and Visuals only. Press Cmd+K to search tools and settings together, or Cmd+1 to Cmd+4 to jump straight to a tool. The DJ is now a screen of its own under the top bar instead of a panel inside the library.
- Your input and output devices are one pill in the top bar. A capture error, a busy device or a disconnected one shows on the pill itself, without opening it.
- Settings is a sheet with categories, and every setting says what it does. Reset to defaults is in About.
- Tune and Expand sit on the visualizer strip when you point at it: Tune opens Settings at Visuals, Expand goes to visuals only.
- Tools you don't use can be hidden in Settings, Launcher. Listen and Visuals only always stay.
- Stems no longer has an Exit stems button: press Esc, or choose Listen in Tools.

- On the Stems screen, turning your Mac's volume down is now heard straight away, and the lanes, meters, spectrum and stage hold still when you change it. Before, every change was heard 3 to 4 seconds late, the same delay as the Stems sound, and then the screen jumped the opposite way. Turning it up still takes those few seconds, so the music already on its way can never come out louder than you set it.

- A stage beside the Stems spectrum shows each part as a cloud of dots, labelled with its name: across by stereo position, Left to Right, and up from low sounds at the bottom to high at the top. Mono parts are narrow columns; wide ones spread out. Muting a part or soloing another takes it off the stage.
- On a song without synced lyrics, the Stems screen no longer keeps empty room at the bottom for the lyric line. The panel takes that space. Room is still kept while lyrics are loading.
- The meters beside each part's name now use the same scale as its lane, so a quiet part no longer looks empty. A white tick holds the recent peak for a second, then falls back.
- The Stems meters, lanes and spectrum now look the same whatever the Mac's volume is set to. Before, they shrank as the volume went down: at half volume, everything read far lower than the music actually is. The new stage was built to ignore the Mac's volume setting from the start.

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Lyrics & display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems card in Tools and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Press Esc, or choose Listen in Tools, to bring the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. Its card in Tools is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems card waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ screen stops drawing and polling while you are on another screen.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- On the DJ screen, the player controls are tidied into one line under a full-width progress bar, with the like button beside the song title.

- On the DJ screen the player bar is gone, and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ screen fills the window under the top bar, with the visualizer along the bottom. Esc goes back to Listen.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills its screen and takes its colours from what's playing, like the rest of the app. Auto DJ keeps going when you leave the DJ screen, with a green dot on Tools to show it is on.

## 1.7.1 (prompt)

- In Settings, Visuals, each style now shows a small picture of what it draws, in your colours. Before, the style boxes were blank.
- Settings now asks which visualizer you are changing: the strip under the equalizer, or full screen. Each keeps its own style and motion. Resetting one is at the bottom of the page.
- The bottom of the Settings sidebar shows your version and a Check for updates button, on every page.
- The top bar is slimmer, and Settings now matches the app's colours instead of a cold blue-grey.

- One Tools button in the top bar now opens every tool: Listen, DJ, Stems and Visuals only. Press Cmd+K to search tools and settings together, or Cmd+1 to Cmd+4 to jump straight to a tool. The DJ is now a screen of its own under the top bar instead of a panel inside the library.
- Your input and output devices are one pill in the top bar. A capture error, a busy device or a disconnected one shows on the pill itself, without opening it.
- Settings is a sheet with categories, and every setting says what it does. Reset to defaults is in About.
- Tune and Expand sit on the visualizer strip when you point at it: Tune opens Settings at Visuals, Expand goes to visuals only.
- Tools you don't use can be hidden in Settings, Launcher. Listen and Visuals only always stay.
- Stems no longer has an Exit stems button: press Esc, or choose Listen in Tools.

- On the Stems screen, turning your Mac's volume down is now heard straight away, and the lanes, meters, spectrum and stage hold still when you change it. Before, every change was heard 3 to 4 seconds late, the same delay as the Stems sound, and then the screen jumped the opposite way. Turning it up still takes those few seconds, so the music already on its way can never come out louder than you set it.

- A stage beside the Stems spectrum shows each part as a cloud of dots, labelled with its name: across by stereo position, Left to Right, and up from low sounds at the bottom to high at the top. Mono parts are narrow columns; wide ones spread out. Muting a part or soloing another takes it off the stage.
- On a song without synced lyrics, the Stems screen no longer keeps empty room at the bottom for the lyric line. The panel takes that space. Room is still kept while lyrics are loading.
- The meters beside each part's name now use the same scale as its lane, so a quiet part no longer looks empty. A white tick holds the recent peak for a second, then falls back.
- The Stems meters, lanes and spectrum now look the same whatever the Mac's volume is set to. Before, they shrank as the volume went down: at half volume, everything read far lower than the music actually is. The new stage was built to ignore the Mac's volume setting from the start.

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Lyrics & display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems card in Tools and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Press Esc, or choose Listen in Tools, to bring the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. Its card in Tools is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems card waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ screen stops drawing and polling while you are on another screen.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- On the DJ screen, the player controls are tidied into one line under a full-width progress bar, with the like button beside the song title.

- On the DJ screen the player bar is gone, and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ screen fills the window under the top bar, with the visualizer along the bottom. Esc goes back to Listen.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills its screen and takes its colours from what's playing, like the rest of the app. Auto DJ keeps going when you leave the DJ screen, with a green dot on Tools to show it is on.

## 1.7.0 (prompt)

- One Tools button in the top bar now opens every tool: Listen, DJ, Stems and Visuals only. Press Cmd+K to search tools and settings together, or Cmd+1 to Cmd+4 to jump straight to a tool. The DJ is now a screen of its own under the top bar instead of a panel inside the library.
- Your input and output devices are one pill in the top bar. A capture error, a busy device or a disconnected one shows on the pill itself, without opening it.
- Settings is a sheet with categories, and every setting says what it does. Reset to defaults is in About.
- Tune and Expand sit on the visualizer strip when you point at it: Tune opens Settings at Visuals, Expand goes to visuals only.
- Tools you don't use can be hidden in Settings, Launcher. Listen and Visuals only always stay.
- Stems no longer has an Exit stems button: press Esc, or choose Listen in Tools.

- On the Stems screen, turning your Mac's volume down is now heard straight away, and the lanes, meters, spectrum and stage hold still when you change it. Before, every change was heard 3 to 4 seconds late, the same delay as the Stems sound, and then the screen jumped the opposite way. Turning it up still takes those few seconds, so the music already on its way can never come out louder than you set it.

- A stage beside the Stems spectrum shows each part as a cloud of dots, labelled with its name: across by stereo position, Left to Right, and up from low sounds at the bottom to high at the top. Mono parts are narrow columns; wide ones spread out. Muting a part or soloing another takes it off the stage.
- On a song without synced lyrics, the Stems screen no longer keeps empty room at the bottom for the lyric line. The panel takes that space. Room is still kept while lyrics are loading.
- The meters beside each part's name now use the same scale as its lane, so a quiet part no longer looks empty. A white tick holds the recent peak for a second, then falls back.
- The Stems meters, lanes and spectrum now look the same whatever the Mac's volume is set to. Before, they shrank as the volume went down: at half volume, everything read far lower than the music actually is. The new stage was built to ignore the Mac's volume setting from the start.

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Lyrics & display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems card in Tools and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Press Esc, or choose Listen in Tools, to bring the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. Its card in Tools is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems card waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ screen stops drawing and polling while you are on another screen.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- On the DJ screen, the player controls are tidied into one line under a full-width progress bar, with the like button beside the song title.

- On the DJ screen the player bar is gone, and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ screen fills the window under the top bar, with the visualizer along the bottom. Esc goes back to Listen.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills its screen and takes its colours from what's playing, like the rest of the app. Auto DJ keeps going when you leave the DJ screen, with a green dot on Tools to show it is on.

## 1.6.5 (prompt)

- On the Stems screen, turning your Mac's volume down is now heard straight away, and the lanes, meters, spectrum and stage hold still when you change it. Before, every change was heard 3 to 4 seconds late, the same delay as the Stems sound, and then the screen jumped the opposite way. Turning it up still takes those few seconds, so the music already on its way can never come out louder than you set it.

- A stage beside the Stems spectrum shows each part as a cloud of dots, labelled with its name: across by stereo position, Left to Right, and up from low sounds at the bottom to high at the top. Mono parts are narrow columns; wide ones spread out. Muting a part or soloing another takes it off the stage.
- On a song without synced lyrics, the Stems screen no longer keeps empty room at the bottom for the lyric line. The panel takes that space. Room is still kept while lyrics are loading.
- The meters beside each part's name now use the same scale as its lane, so a quiet part no longer looks empty. A white tick holds the recent peak for a second, then falls back.
- The Stems meters, lanes and spectrum now look the same whatever the Mac's volume is set to. Before, they shrank as the volume went down: at half volume, everything read far lower than the music actually is. The new stage was built to ignore the Mac's volume setting from the start.

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems button and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Esc or Exit stems brings the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. The button is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems button waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ view stops drawing and polling while its panel is closed.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.


## 1.6.4 (prompt)

- A stage beside the Stems spectrum shows each part as a cloud of dots, labelled with its name: across by stereo position, Left to Right, and up from low sounds at the bottom to high at the top. Mono parts are narrow columns; wide ones spread out. Muting a part or soloing another takes it off the stage.
- On a song without synced lyrics, the Stems screen no longer keeps empty room at the bottom for the lyric line. The panel takes that space. Room is still kept while lyrics are loading.
- The meters beside each part's name now use the same scale as its lane, so a quiet part no longer looks empty. A white tick holds the recent peak for a second, then falls back.
- The Stems meters, lanes and spectrum now look the same whatever the Mac's volume is set to. Before, they shrank as the volume went down: at half volume, everything read far lower than the music actually is. The new stage was built to ignore the Mac's volume setting from the start.

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems button and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Esc or Exit stems brings the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. The button is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems button waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ view stops drawing and polling while its panel is closed.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.6.3 (prompt)

- The lyric line in full-screen visuals and on the Stems screen now moves with the song. Each word lights up as it is sung, the word being sung lifts a little, and the line grows when the music gets louder. To turn it off, go to Settings, Display, Kinetic lyrics.
- Word timing is a best guess from when each line starts, unless the lyrics come with their own word timing. While Stems is open, it follows the singer's voice instead.
- Lyrics that come with word timing no longer show the timing codes as text.

- New Stems screen. Open it from the Stems button and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Esc or Exit stems brings the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. The button is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems button waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ view stops drawing and polling while its panel is closed.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.6.2 (prompt)

- New Stems screen. Open it from the Stems button and the song splits live into drums, bass, vocals and the rest, each with its own slider, a lane that scrolls with the music and a layered spectrum. Esc or Exit stems brings the normal sound straight back.
- The first time you open it, the app downloads the separation model: 287 MB, once. After that it needs about 850 MB of disk in all, the compiled model plus the cache your Mac builds the first time it loads it. Nothing is sent anywhere; the music is separated on your Mac.
- Stems needs a Mac with Apple Silicon and macOS 15 or later. The button is hidden on anything else.
- Separating takes a moment, so the sound is delayed by a few seconds while Stems is open. Lyrics, the progress bar, the artwork and the title now follow what you hear rather than what Spotify reports.
- Auto DJ, Mix now and Learn playlists are unavailable while Stems is open, and the Stems button waits for a mix already under way to finish.

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ view stops drawing and polling while its panel is closed.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.6.1 (prompt)

- The DJ view now has controls you can play along with: Mix now, Echo, Filter, and Low, Mid and High kills. Mix now starts the change to the next song straight away, in the style shown. Echo and Filter work while you hold them and let go when you do. A kill takes that part of the sound out until you press it again, and hands it back when the next song comes in, so nothing is left missing.
- If you don't press anything, Auto DJ hands over at the end of the song as it always has, and you can watch it work the same buttons while it does. Taking hold of one mid-handover makes that one yours; Auto DJ keeps the rest.
- Between Now playing and Up next, a timeline shows what is about to happen to the sound at the changeover: the fade, the filter sweep or the echo, and when the next song comes in. It is drawn from the same numbers the sound is played from, so what you see is what you hear.
- A Camelot key wheel beside "Also in the running" shows where the playing song, the pick and the runners-up sit by key, and why the pick fits. Click a song on the wheel to choose it.
- Up next always names the song that will actually play next, including one Auto DJ or the DJ view already queued, and Mix now never queues a song a second time.
- The DJ view stops drawing and polling while its panel is closed.

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.6.0 (prompt)

- AI Enhance no longer turns every band up a little on most music. Spotify's streams carry almost nothing above 16 kHz, and that empty top end threw off the enhancer's comparison, so a song that already sounded right was raised about 1.5 dB everywhere else. It now changes only the balance, so it turns a boomy song's bass down as readily as it lifts a thin one.

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.20 (prompt)

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- The Limit meter in the Effects bar now moves with the music. A faint fill shows how close the loudest moments come to the limiter, full when they touch it, and it sits lower with your Mac's volume turned down. The solid fill and the number still show how much the limiter is actually turning them down, which on most music is nothing.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.19 (prompt)

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.
- The Add to queue setting under Spotify no longer runs into the Reconnect and Sign out buttons, and its description no longer claims Spotify can't reorder or remove queued songs. The Spotify app can; it is Electron that can't.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.18 (prompt)

- Add to queue puts the song straight into Spotify's queue again, so skipping always lands on it. Holding songs in Electron's Up Next until the last 30 seconds is now a choice, in Settings under Spotify: Add to queue, Last 30 s. That keeps the list draggable, and the skip handling described below applies to it. With songs going straight to Spotify, Auto DJ waits until the ones you queued have played before it picks again.

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.17 (prompt)

- In visuals-only mode the Settings and Exit visuals buttons now fade out with the pointer, once it has sat still over the visuals for three seconds, and fade back the moment you move. Nothing is left on screen over a full-window visual.

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.16 (prompt)

- Skipping with your Mac's media keys, in Spotify or on AirPods now keeps to your queue when you skip twice in a row. The second skip usually played the playlist's next song instead of the next one you queued, because the app judged it against what Spotify had said before the first skip finished. It now checks again until Spotify describes the song that is actually playing. It also waits until your song is first in line before skipping onto it: a song you queued from the playlist you were playing could be skipped onto before Spotify had it, and turn up a song late.

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.15 (prompt)

- The pointer now waits three seconds before hiding over the visuals, instead of vanishing the moment it arrives, and any movement brings it straight back.
- Fixed the pointer staying invisible after you swiped away to another window while it sat over the visuals. It stayed hidden over whatever you landed on until you came back and moved it off. It is now restored whenever the window loses focus or the pointer leaves it.

## 1.5.14 (prompt)

- The mouse pointer now disappears while it is over the visuals, and comes back as soon as you move off them. It works the same in visuals-only mode, where the visuals fill the window, and in the normal layout, where they are the strip above the player.

## 1.5.13 (prompt)

- Skipping with your Mac's media keys, in Spotify or on AirPods now lands on the song you queued. Spotify sometimes carried out the app's skip before it had taken your song, so the playlist's next song played and yours turned up one song later. The app now waits until Spotify has your song before skipping onto it. While you have a song waiting it also notices a skip within a couple of seconds with the window hidden, instead of up to ten.

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.12 (prompt)

- System Audio can now capture your Mac's sound without the screen-share prompt. On macOS 14.2 or later it listens to the system's audio directly, so there is no screen to pick and no screen-recording indicator. macOS asks once for permission to record system audio; if you say no, or your Mac is older, System Audio falls back to the screen-share method it used before. It is off for now, so nothing changes until you ask: open Settings, find System audio capture under Audio, and choose Auto. It takes effect the next time System Audio starts. If audio ever stops, choose Screen share to go back.

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first, longer while the window is hidden. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.11 (prompt)

- Auto effects now works below full Mac volume. The bass exciter sat at 0% for most people, because AI Enhance measured the music after the volume slider had turned it down, and at normal listening levels the bass never looked strong enough to need it. AI Enhance now hears the song at the same level whatever the slider is set to, so its EQ also behaves the same at any volume, and quiet songs are remembered at normal volume rather than only near full.
- You can now see when Auto effects changes something: the Width or Exciter knob it just moved pulses and its value lights up, the same way the EQ bars do, and the Effects label below glows so you can tell even with the panel closed.

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first, longer while the window is hidden. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.10 (prompt)

- Skipping a song now keeps to your queue. Electron hands its next song to Spotify only in the last half minute of the one playing, so a skip before that played the playlist's next song and passed over what you had lined up in Up Next, or the song Auto DJ had picked. The skip button in the app now sends your song first. A skip made in Spotify, with the media keys or on AirPods is noticed once the song changes: the app queues your song and skips once more, so you may hear a second or two of the other song first, longer while the window is hidden. Going back a song, or picking one yourself, is left alone.

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.9 (prompt)

- The AI DJ has its own card beside the songs, with its face, what it is saying, and what Auto DJ is doing next. It now moves with the music: it nods on the beat, sways side to side, and its hands pump along. It stands still when nothing is playing.
- Swap now sits right under the suggested song.
- The EQ bands in the DJ view are drawn as thin stems with a dot at the tip, blue for a boost and coral for a cut, so the AI's changes stand out from the music behind them.

- The DJ has a face: a small robot that blinks while it waits, looks around while it listens, and talks while the DJ's voice plays.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.8 (prompt)

- The DJ has a face: a small robot beside the Up next song. It blinks while it waits, looks around while it listens, talks while the DJ's voice plays, and bobs on the beat during a changeover.
- The EQ in the DJ view is now drawn as one bar per band, up for a boost and down for a cut, like the sliders in the EQ panel, instead of a wavy line.
- The expanded DJ view fits on one screen with no scrolling; the list of other contenders scrolls inside its own box. The player controls in it are tidied into one line under a full-width progress bar, with the like button beside the song title.

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ bands moving over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.7 (prompt)

- With the DJ view expanded, the player bar is gone and its controls (play, skip, shuffle, repeat, like, the scrubber and volume) sit in the Now playing card. The top bar hides too; move the pointer to the top of the window and it slides back.
- The DJ view no longer says the next transition is a straight cut while it is still choosing a song, or that nothing has been heard yet while it listens before picking.

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer stays along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ curve bending over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ curve AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.6 (prompt)

- The DJ view can now fill the whole window: press Expand in its top bar. The visualizer and the player stay along the bottom, and Esc brings it back to its usual size.
- "What the AI is doing" is now a live picture instead of a row of numbers: the music's spectrum moving, AI Enhance's EQ curve bending over it, and during a filter changeover a wall sweeping up from the bass as the low end drains out. Under it, the stereo width opening up, the exciter, each echo repeat pulsing on the beat as it fades, and the song's level dipping under the DJ's voice.

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ curve AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.5 (prompt)

- The DJ view now shows what the AI is doing to the sound, live, in a strip under the two songs: the EQ curve AI Enhance is applying, the stereo width and bass exciter it sets when Auto effects is on, and during a changeover the filter, echo, song level and how far the music dips under the DJ's voice. Each part lights up while it's actually doing something. Before, the EQ was hidden behind the DJ view and the transitions had no readout at all.

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.4 (prompt)

- The menu bar HUD now goes away when nothing is playing, and comes back the moment something does. It used to sit over whatever you were working in showing a song that had already stopped. It waits about four seconds before going, so the gap between two tracks doesn't blink it out — and switching it on still shows it briefly even with the music paused, so you can see the switch did something.

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.3 (prompt)

- The DJ's voice now follows your Mac's volume. The music reaches the app already turned down by the volume slider, but the voice was made inside the app at full level, so at anything below full volume it came out far louder than the song: about 30 dB louder at 60%. It now sits just above the music at any volume, and the slider turns both down together.
- Auto DJ no longer says a pick "plays after the songs already in your queue" when it is the next song to play. That message was wrong whenever the pick also appeared further down the playlist you were playing, which is nearly always, and it also stopped the DJ naming the song at the changeover.
- A brief Spotify hiccup while the DJ reads a playlist no longer leaves it stuck on "Couldn't read that source" for the rest of the session. It tries again, waiting a little longer each time.

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.2 (prompt)

- Queueing a song from the app now puts it in Electron's own Up Next, which you can reorder by dragging and take songs out of. Each one is handed to Spotify about half a minute before it plays. This is the only way it can work: Spotify's queue can be added to and read, and nothing else — there is no way to reorder it or take anything back out — so a song that has reached Spotify can only be skipped when it plays. The queue page now shows both lists, with Spotify's marked as fixed and the reason on screen. With Auto DJ on, the songs you queued yourself play first and the DJ picks again after them.

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.1 (prompt)

- The app's name in the top left is now a switch. Click Electron and the EQ, the enhancer and the effects all drop out of circuit at once, so you hear your audio exactly as it arrives, with a RAW marker beside the name while they are out. Click it again and they all come back. Doing this by hand meant three controls in three places. If Live was off it switches on, because your Mac's sound goes out through the app — an app that isn't playing is silent, not unprocessed — and it goes back off when you switch RAW off again. The logo next to the name is still the reload button.

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.5.0 (prompt)

- Auto DJ. Switch it on in the DJ view and the DJ picks and queues every next song by itself, from the playlist you're playing or one you choose. About 20 seconds into each song it shows what it will play next and why; half a minute before the end it hands that song to Spotify. Until then you can swap the pick or choose another. Once a song is queued it can't be taken back, because Spotify gives no way to remove from the queue, so the only undo is skipping it when it plays. It never repeats a song in the same session.
- The DJ now mixes from one song into the next instead of cutting. Turn crossfade off in Spotify first, since the DJ does its own. It picks the transition to suit the pair: an echo of the last bar, timed to the beat, carrying on under the next song; a filter sweep that drains the bass out first when the keys would clash; or a fade. You can choose one yourself, or a straight cut.
- The DJ's voice now speaks at the changeover, over the end of the song that's finishing, and names the next song: "Next, Fade by Alex Lustig: same key, seven BPM down." It no longer talks over the middle of a song.
- The DJ view is redesigned: what's playing and what's next side by side, a score for how well they fit, the reasons broken into key, tempo and energy, and the other contenders beside them. It fills the panel and takes its colours from what's playing, like the rest of the app. With Auto DJ on, the panel stays open when you move the mouse away; the close button and Esc still close it.

## 1.4.39 (prompt)

- Every animation in the app could stop while you were using it. Coming back to the window and clicking somewhere would leave the visualizer, the meters and the rest frozen, with the music still playing, until you switched to another window and back. To save power the app works out whether anything is covering its window, and that answer could go stale and then stay stale, because nothing asked again. Clicking or typing in the window now settles it on the spot: neither reaches a window nobody can see.
- In a playlist, the copy 2 of 3 marker on a repeated song is no longer cut off to cop…. It was being truncated along with the song's title, which left the one part of the row you cannot guess from the rest of it unreadable.
- Removing a song from a playlist, or dragging one to a new place in it, now actually changes the playlist. Since opening a playlist from the library, both had been doing nothing: the song vanished from the list, Spotify was told, Spotify said yes, and nothing happened — the song came back the next time the app re-read the playlist. Anything you removed or reordered since is still there and can be removed again.
- A song that appears more than once in a playlist now says so, and you can remove a single copy. Repeated rows are labelled copy 2 of 3, and right-clicking one offers Remove this copy alongside Remove all 3 copies. The copies you keep stay exactly where they were in the playlist — though in Spotify they will show today's date added, and your name as the one who added them, because keeping them means putting them back.
- Unplugging your headphones and plugging them back in no longer leaves the app silent until you re-pick your input. The capture could stop passing sound without ever reporting a fault, so the app went on looking connected while the visualizer sat flat and nothing came out. It now notices the silence after a device is plugged in or unplugged and reopens the input by itself.
- The DJ view can now learn your playlists overnight. Press Learn playlists, tick the playlists you want, and the app plays a short slice of the start, middle and end of each song through Spotify, silently, so the DJ knows its key, tempo and loudness without you having played it. It only touches the playlists you tick, keeps your Mac awake while it works, and never plays out loud: the app is muted for the whole run and sound is restored only once Spotify has stopped. If the app is ever closed mid-run it comes back muted with a banner and an Unmute button. Every song it plays shows up in your Spotify listening history. Turn crossfade off in Spotify first, since a crossfade blends the next song into the end of each one, which the run listens to.
- Tempo is now stored from the clearest moment of each song instead of its last few seconds. The end of a song is often a fade or a slow outro, so the tempo the DJ view held for some tracks was wrong.
- The app no longer stops remembering songs after a fixed number. There is no limit on how many it keeps.
- The logo in the top left reloads the app. Hover it and it turns into a refresh arrow; click it and the whole window reloads from scratch, for the times something has got stuck and the only way out was quitting and reopening. Your settings, sign-in and chosen input device all come back with it. One exception: if you were on System Audio you'll need to press System Audio again afterwards, because macOS asks for Screen Recording permission every time that capture is started and the app will not do that to you unprompted.
- The app no longer gives up on an audio input that stops responding. After it had been sitting idle, macOS could stop delivering sound from your input device, and the three attempts the app made to reopen it all went inside about a second — too fast for a device that usually needs longer than that to come back. It then told you to pick the device again by hand, which is exactly what it had just stopped doing. It now keeps trying, waiting longer between attempts, and tries once more the moment you come back to the window. The message says it's reconnecting, and clears itself when the sound returns.
- That message no longer sits on top of the Live switch. It was see-through, so the buttons underneath read straight through the sentence.
- The DJ view has been rebuilt around what it is actually telling you. The track you're mixing out of now leads with its Camelot key and tempo, every suggestion carries its own key, how far round the wheel it sits and how far the tempo has to move, and a four-rung gauge down the left shows at a glance how closely each one fits. A track the app hasn't measured reads as unmeasured rather than as a bad match.
- Importing folders from Spotify now picks up a change you made minutes ago. The app reads the Spotify desktop app's own cache, and it was only reading the part Spotify had already filed away — so a playlist you had just moved into a folder could keep showing up loose at the top level for hours, however many times you re-imported. It now also reads what Spotify is still writing, which is where a recent change lives.
- Folders come from that import, not from the refresh button. Spotify's API has no folders in it at all, so refreshing re-fetches your playlists and what's playing but can never move one into a folder — use Import folders from Spotify in the library panel for that.
- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.38 (prompt)

- Removing a song from a playlist, or dragging one to a new place in it, now actually changes the playlist. Since opening a playlist from the library, both had been doing nothing: the song vanished from the list, Spotify was told, Spotify said yes, and nothing happened — the song came back the next time the app re-read the playlist. Anything you removed or reordered since is still there and can be removed again.
- A song that appears more than once in a playlist now says so, and you can remove a single copy. Repeated rows are labelled copy 2 of 3, and right-clicking one offers Remove this copy alongside Remove all 3 copies. The copies you keep stay exactly where they were in the playlist — though in Spotify they will show today's date added, and your name as the one who added them, because keeping them means putting them back.
- Unplugging your headphones and plugging them back in no longer leaves the app silent until you re-pick your input. The capture could stop passing sound without ever reporting a fault, so the app went on looking connected while the visualizer sat flat and nothing came out. It now notices the silence after a device is plugged in or unplugged and reopens the input by itself.
- The DJ view can now learn your playlists overnight. Press Learn playlists, tick the playlists you want, and the app plays a short slice of the start, middle and end of each song through Spotify, silently, so the DJ knows its key, tempo and loudness without you having played it. It only touches the playlists you tick, keeps your Mac awake while it works, and never plays out loud: the app is muted for the whole run and sound is restored only once Spotify has stopped. If the app is ever closed mid-run it comes back muted with a banner and an Unmute button. Every song it plays shows up in your Spotify listening history. Turn crossfade off in Spotify first, since a crossfade blends the next song into the end of each one, which the run listens to.
- Tempo is now stored from the clearest moment of each song instead of its last few seconds. The end of a song is often a fade or a slow outro, so the tempo the DJ view held for some tracks was wrong.
- The app no longer stops remembering songs after a fixed number. There is no limit on how many it keeps.
- The logo in the top left reloads the app. Hover it and it turns into a refresh arrow; click it and the whole window reloads from scratch, for the times something has got stuck and the only way out was quitting and reopening. Your settings, sign-in and chosen input device all come back with it. One exception: if you were on System Audio you'll need to press System Audio again afterwards, because macOS asks for Screen Recording permission every time that capture is started and the app will not do that to you unprompted.
- The app no longer gives up on an audio input that stops responding. After it had been sitting idle, macOS could stop delivering sound from your input device, and the three attempts the app made to reopen it all went inside about a second — too fast for a device that usually needs longer than that to come back. It then told you to pick the device again by hand, which is exactly what it had just stopped doing. It now keeps trying, waiting longer between attempts, and tries once more the moment you come back to the window. The message says it's reconnecting, and clears itself when the sound returns.
- That message no longer sits on top of the Live switch. It was see-through, so the buttons underneath read straight through the sentence.
- The DJ view has been rebuilt around what it is actually telling you. The track you're mixing out of now leads with its Camelot key and tempo, every suggestion carries its own key, how far round the wheel it sits and how far the tempo has to move, and a four-rung gauge down the left shows at a glance how closely each one fits. A track the app hasn't measured reads as unmeasured rather than as a bad match.
- Importing folders from Spotify now picks up a change you made minutes ago. The app reads the Spotify desktop app's own cache, and it was only reading the part Spotify had already filed away — so a playlist you had just moved into a folder could keep showing up loose at the top level for hours, however many times you re-imported. It now also reads what Spotify is still writing, which is where a recent change lives.
- Folders come from that import, not from the refresh button. Spotify's API has no folders in it at all, so refreshing re-fetches your playlists and what's playing but can never move one into a folder — use Import folders from Spotify in the library panel for that.
- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.37 (prompt)

- The DJ view can now learn your playlists overnight. Press Learn playlists, tick the playlists you want, and the app plays a short slice of the start, middle and end of each song through Spotify, silently, so the DJ knows its key, tempo and loudness without you having played it. It only touches the playlists you tick, keeps your Mac awake while it works, and never plays out loud: the app is muted for the whole run and sound is restored only once Spotify has stopped. If the app is ever closed mid-run it comes back muted with a banner and an Unmute button. Every song it plays shows up in your Spotify listening history. Turn crossfade off in Spotify first, since a crossfade blends the next song into the end of each one, which the run listens to.
- Tempo is now stored from the clearest moment of each song instead of its last few seconds. The end of a song is often a fade or a slow outro, so the tempo the DJ view held for some tracks was wrong.
- The app no longer stops remembering songs after a fixed number. There is no limit on how many it keeps.
- The logo in the top left reloads the app. Hover it and it turns into a refresh arrow; click it and the whole window reloads from scratch, for the times something has got stuck and the only way out was quitting and reopening. Your settings, sign-in and chosen input device all come back with it. One exception: if you were on System Audio you'll need to press System Audio again afterwards, because macOS asks for Screen Recording permission every time that capture is started and the app will not do that to you unprompted.
- The app no longer gives up on an audio input that stops responding. After it had been sitting idle, macOS could stop delivering sound from your input device, and the three attempts the app made to reopen it all went inside about a second — too fast for a device that usually needs longer than that to come back. It then told you to pick the device again by hand, which is exactly what it had just stopped doing. It now keeps trying, waiting longer between attempts, and tries once more the moment you come back to the window. The message says it's reconnecting, and clears itself when the sound returns.
- That message no longer sits on top of the Live switch. It was see-through, so the buttons underneath read straight through the sentence.
- The DJ view has been rebuilt around what it is actually telling you. The track you're mixing out of now leads with its Camelot key and tempo, every suggestion carries its own key, how far round the wheel it sits and how far the tempo has to move, and a four-rung gauge down the left shows at a glance how closely each one fits. A track the app hasn't measured reads as unmeasured rather than as a bad match.
- Importing folders from Spotify now picks up a change you made minutes ago. The app reads the Spotify desktop app's own cache, and it was only reading the part Spotify had already filed away — so a playlist you had just moved into a folder could keep showing up loose at the top level for hours, however many times you re-imported. It now also reads what Spotify is still writing, which is where a recent change lives.
- Folders come from that import, not from the refresh button. Spotify's API has no folders in it at all, so refreshing re-fetches your playlists and what's playing but can never move one into a folder — use Import folders from Spotify in the library panel for that.
- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.36 (prompt)

- The logo in the top left reloads the app. Hover it and it turns into a refresh arrow; click it and the whole window reloads from scratch, for the times something has got stuck and the only way out was quitting and reopening. Your settings, sign-in and chosen input device all come back with it. One exception: if you were on System Audio you'll need to press System Audio again afterwards, because macOS asks for Screen Recording permission every time that capture is started and the app will not do that to you unprompted.
- The app no longer gives up on an audio input that stops responding. After it had been sitting idle, macOS could stop delivering sound from your input device, and the three attempts the app made to reopen it all went inside about a second — too fast for a device that usually needs longer than that to come back. It then told you to pick the device again by hand, which is exactly what it had just stopped doing. It now keeps trying, waiting longer between attempts, and tries once more the moment you come back to the window. The message says it's reconnecting, and clears itself when the sound returns.
- That message no longer sits on top of the Live switch. It was see-through, so the buttons underneath read straight through the sentence.
- The DJ view has been rebuilt around what it is actually telling you. The track you're mixing out of now leads with its Camelot key and tempo, every suggestion carries its own key, how far round the wheel it sits and how far the tempo has to move, and a four-rung gauge down the left shows at a glance how closely each one fits. A track the app hasn't measured reads as unmeasured rather than as a bad match.
- Importing folders from Spotify now picks up a change you made minutes ago. The app reads the Spotify desktop app's own cache, and it was only reading the part Spotify had already filed away — so a playlist you had just moved into a folder could keep showing up loose at the top level for hours, however many times you re-imported. It now also reads what Spotify is still writing, which is where a recent change lives.
- Folders come from that import, not from the refresh button. Spotify's API has no folders in it at all, so refreshing re-fetches your playlists and what's playing but can never move one into a folder — use Import folders from Spotify in the library panel for that.
- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.35 (prompt)

- The app no longer gives up on an audio input that stops responding. After it had been sitting idle, macOS could stop delivering sound from your input device, and the three attempts the app made to reopen it all went inside about a second — too fast for a device that usually needs longer than that to come back. It then told you to pick the device again by hand, which is exactly what it had just stopped doing. It now keeps trying, waiting longer between attempts, and tries once more the moment you come back to the window. The message says it's reconnecting, and clears itself when the sound returns.
- That message no longer sits on top of the Live switch. It was see-through, so the buttons underneath read straight through the sentence.
- The DJ view has been rebuilt around what it is actually telling you. The track you're mixing out of now leads with its Camelot key and tempo, every suggestion carries its own key, how far round the wheel it sits and how far the tempo has to move, and a four-rung gauge down the left shows at a glance how closely each one fits. A track the app hasn't measured reads as unmeasured rather than as a bad match.
- Importing folders from Spotify now picks up a change you made minutes ago. The app reads the Spotify desktop app's own cache, and it was only reading the part Spotify had already filed away — so a playlist you had just moved into a folder could keep showing up loose at the top level for hours, however many times you re-imported. It now also reads what Spotify is still writing, which is where a recent change lives.
- Folders come from that import, not from the refresh button. Spotify's API has no folders in it at all, so refreshing re-fetches your playlists and what's playing but can never move one into a folder — use Import folders from Spotify in the library panel for that.
- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.34 (prompt)

- The DJ view has been rebuilt around what it is actually telling you. The track you're mixing out of now leads with its Camelot key and tempo, every suggestion carries its own key, how far round the wheel it sits and how far the tempo has to move, and a four-rung gauge down the left shows at a glance how closely each one fits. A track the app hasn't measured reads as unmeasured rather than as a bad match.
- Importing folders from Spotify now picks up a change you made minutes ago. The app reads the Spotify desktop app's own cache, and it was only reading the part Spotify had already filed away — so a playlist you had just moved into a folder could keep showing up loose at the top level for hours, however many times you re-imported. It now also reads what Spotify is still writing, which is where a recent change lives.
- Folders come from that import, not from the refresh button. Spotify's API has no folders in it at all, so refreshing re-fetches your playlists and what's playing but can never move one into a folder — use Import folders from Spotify in the library panel for that.
- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.33 (prompt)

- When your headphones or speakers reconnect, the sound goes back to them. Until now the app stayed pointed at the device that had gone, so AirPods coming out of their case left it playing nowhere, and the only way back was to pick the device again by hand. The same goes for the device the app listens to: if it disconnects, the app says so and picks it up again when it returns, instead of retrying three times and then blaming the device for not responding.
- The output picker no longer claims you are on the system default when your chosen device has disconnected. It names the device and says it is disconnected, which is what is actually true — the app is still set to it, and goes back to it when it reconnects.
- A refresh button in the library panel, next to Queue and DJ. It re-fetches your playlists, the open playlist, your saved albums, the queue and what's playing — for changes you made in Spotify on your phone or on the web, which the app otherwise only notices on its own schedule.
- Changing tracks no longer jumps straight to the new colours on some songs. Covers the app can't pull a colour from — black-and-white sleeves, mostly — used to cut the whole app back to your chosen palette, and then cut again on the next song. Both now fade like every other change.
- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.32 (prompt)

- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The particles visualizer keeps up with your screen again with Glow on. Every particle and each waveform line was blurred separately on every frame, which held the strip above the player to about 40–90 frames a second on a 120 Hz display, and full screen to about 40, with a processor core kept busy. The glow is now drawn once and reused, so it looks the same and runs at the display's full rate.
- Changing tracks now dissolves the album-art backdrop from one cover to the next over about two seconds, and the app's colours move with it. The old cover used to disappear the moment the new one began fading in, so every track change flashed through to the bare background.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.31 (prompt)

- The visualizer and the EQ's level bars no longer shrink when you turn your Mac's volume down. The volume slider turns the music down before the app can hear it, so at a normal listening volume the visuals barely moved. The app now adds that back for what it shows and measures, and only there: your volume works exactly as before, and the OUT meter still shows the real level going to your speakers or headphones.
- The app stops drawing when nobody can see it, covered by other windows, on another desktop or minimized, so it uses far less power while you work in something else. The sound never changes. A new setting under Performance chooses what happens while it's still on screen behind another app: Full, Reduced (the default: the visualizer at 30 fps, the EQ meters paused) or Pause.
- Level matching never actually did anything, and the DJ view never knew a track's tempo: the part of the app that measures loudness and tempo was being blocked from starting. Both work now. Level matching evens out a track once you've heard it through, and with AI Enhance on, the DJ view picks up the tempo of what's playing within about 15 seconds.
- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- With the window out of sight, a new track is picked up as it starts instead of up to ten seconds later, so AI Enhance switches curves on time and each track's measurements stay its own.
- With no audio source connected, the Spotify panel (library, search, artist and album pages) stopped short of the player bar, with the EQ showing through underneath. It now reaches all the way down.
- The line under each song in playlists and search results is one continuous line now, instead of stepping up under the song's title.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.30 (prompt)

- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing. Live off is still silent: nothing plays out of the app until you turn Live on.
- Quitting with Live on could leave your speakers or headphones stuck at full volume. The app now keeps the volume it needs to restore until it has actually restored it, and puts it right the next time it starts if a restore ever fails.
- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it, and your Spotify sign-in can no longer be left half-saved.
- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy. An error in the EQ or notch panel no longer takes the window down, or leaves an empty panel stuck on screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.
- Playlist folders are read more carefully from the Spotify app's cache. A damaged cache file can no longer produce the wrong folders, or use up enough memory to crash the app.
- Changing tracks with album-art tinting on is a little smoother.

## 1.4.29 (prompt)

- Quitting with Live on could leave your speakers or headphones stuck at full volume, with nothing left to put them back. The app now keeps the volume it needs to restore until it has actually restored it, so if a restore ever fails it is put right the next time the app starts.
- If you change your output device's volume yourself while Live is on, turning Live off no longer overwrites your change.

## 1.4.28 (prompt)

- A saved setting the app doesn't recognise — after going back to an older version, for example — no longer stops the app from opening. It falls back to the default instead, and the error screen has a new "Reset appearance & reload" button for anything like it.
- Leaving a playlist and coming back to it no longer loses part of its track list.
- Signing out now forgets which of your playlists contain which tracks, so the next account to sign in doesn't see the last one's markers.
- If the app's own storage fills up, settings that can't be saved no longer crash it — they just aren't remembered after a restart — and your Spotify sign-in can no longer be left half-saved.

## 1.4.27 (prompt)

- The visualizer, the output meters and the EQ curve now work with Live turned off. Visualize-only mode used to draw a flat line, so the app looked switched off even with music playing.
- Live off is still silent: nothing plays out of the app until you turn Live on.

## 1.4.26 (silent)

- If a visualizer style ever runs into an error, it now stops cleanly instead of freezing the picture and keeping a processor core busy until you restart the app.
- An error in the EQ panel no longer takes the whole window down with it, and an error in the notch panel no longer leaves an empty, invisible panel stuck at the top of the screen.
- Checking for updates while one is already downloading no longer risks throwing the download away.

## 1.4.25 (prompt)

- Expanse and Nova are rebuilt. Instead of the same figure drawn in six places, there is one figure in the middle and everything around it is something else: rings of shapes that launch on the beat and travel out past the edges, chains of links threaded outward, and a different ornament in each corner. Nothing on screen is a copy of anything else.
- Expanse's shapes are geometric now — hexagons, stars and angular links with sharp corners, rather than rounded blobs. Nova keeps its curves, which suit the figure at its centre.
- All of it is calmer than it was: fewer shapes, moving more slowly, and dimmer, so the figure in the middle leads and the rest sits behind it.
- The Ambience slider now sets the whole of that outer field rather than just the corner lighting. At zero you get the figure alone on a black screen; at the top, everything brighter than its tuned level.

## 1.4.24 (prompt)

- Expanse and Nova no longer repeat themselves. Both fill the screen by drawing the figure in several places at once, and until now every one of those places showed the same thing at the same instant — so what you saw was one shape stamped out a few times rather than something to watch. Each copy now shows a different moment, a fraction of a second apart, so the pattern travels across the screen and a change of shape moves visibly through it.
- Each copy is drawn in more detail than before, and both styles cost less to draw than they did.

## 1.4.23 (prompt)

- Two new visualizer styles built to fill a fullscreen stage: Expanse and Nova. Scope and Bloom draw one figure in the middle of the screen and leave the corners dark; these take the same two figures and spread them across the whole picture — tiled like wallpaper, radiating outward past the edges, mirrored into all four corners, or orbiting the centre. Nova also throws rings that expand off the screen on the beat. Which arrangement you get changes with the music, on the same rule that already decides when the figure changes shape.
- Scope and Bloom themselves are untouched. The new styles sit beside them in Settings, so nothing you already had set up has moved.
- A soft band of spectrum now runs around the very edge of the stage on the two new styles, under the Ambience slider that already dims the corner lighting.
- Devices that would feed the sound back into itself can no longer be picked. Choosing BlackHole as both the input and the output, or the built-in microphone alongside the built-in speakers, produces a howl that gets louder every pass; those rows are now greyed out in both menus with the reason on hover. If the output you are already on is the one being captured, the output menu says so rather than leaving you to work it out from the noise.
- The two device menus in the top bar close when you click away from them. Opening one used to leave the other stacked open underneath it.

## 1.4.22 (silent)

- Fixed the album page's track list. Each row was being underlined in three places at three slightly different heights, and the song title floated above its own track number and duration instead of sitting level with them.
- Album rows are a little tighter now. They carry no artwork, and on most albums every track is credited to the album artist, so each row was holding a single line of text in space meant for two.

## 1.4.21 (prompt)

- Right-click a song anywhere and you get the full menu. Artist pages, album pages, search results, the queue, your listening stats and the DJ suggestions all had songs you could only play — now every one of them offers Add to playlist, Add to queue, Go to album, Go to artist and Copy Spotify link, the same as the main track list always has.
- Search results used to offer only "Add to queue" on right-click, and album pages a shortened menu of their own. Both now show the same options as everywhere else, and both report it when Spotify refuses an action instead of failing quietly.
- The menu leaves out whatever would not mean anything where you opened it: no "Go to artist" on an artist's own page, no "Go to album" inside an album, and no "Remove from this playlist" on a list that isn't one.

## 1.4.20 (silent)

- Fixed the highlighted line of lyrics being hard to read on some albums. When the artwork's colour came back dark — a sleeve of deep greens or browns — the current line ended up fainter than the unhighlighted lines around it, so the one line you were meant to be reading was the dimmest on screen. It is now lightened just enough to read, keeping the album's colour, and only on the albums where it was too dark to begin with. Every built-in palette, and every album whose colour already read well, is untouched.

## 1.4.19 (prompt)

- New in Settings: "Install updates automatically". With it on, an update installs itself and the app restarts as soon as nothing is playing — it won't cut off a song, and it tells you what changed when it comes back. Off by default; updates keep asking first as they do now.
- The notch HUD no longer swallows clicks meant for the window behind it. An open panel claimed the whole strip across the top of the screen, transparent margin included, so a click aimed at a browser tab brought the music player forward instead. Clicking the panel itself no longer brings the app forward either — only its buttons do anything.
- Album and artist pages are rebuilt. The artwork's colour washes behind the header, albums have a Play button for the whole record, and the column headings stay put as you scroll a long one. Album tracks no longer repeat the album's artist on every row, so a guest credit stands out.
- Right-click a track and you can go to its artist — from a playlist row, and from inside an album.
- "Add to playlist" now marks the playlists that already have the song, and lists those first, so you can see where it is before deciding where it goes. The list fills in over a few seconds the first time you open it each session; a playlist it has not read yet is simply unmarked rather than claimed to be missing the song.
- Artist pages have a Popular section — the artist's top tracks, playable from there, with the full ten behind "Show all". No play counts: Spotify's API does not publish them at any tier, and the number it does publish is a different thing.
- Update checks ask for less and run twice as often, so a new version reaches you sooner.

## 1.4.18 (prompt)

- The notch HUD waits a moment before it opens. Moving the pointer across the notch on the way to a tab or a menu no longer drops the panel on top of what you were reaching for.
- Smoother opening and closing on the notch HUD. The panel, its artwork and its text now arrive together and settle, instead of landing at four slightly different times and drifting to a stop.

## 1.4.17 (silent)

- Fixed the window emptying out after updating to 1.4.15: the equalizer stretched to fill everything and the visualizer and player controls were pushed off the bottom of the screen.
- Fixed update checks reporting "Couldn't reach the update server". 1.4.16 published without the file the updater reads, so every check failed.

## 1.4.16 (silent)

- Fixed the window emptying out after updating to 1.4.15: the equalizer stretched to fill everything and the visualizer and player controls were pushed off the bottom of the screen.

## 1.4.15 (prompt)

- Right-click the track in the player bar for the same menu the track rows have: add to a playlist, add to the queue, save or remove from Liked Songs, go to the album or artist, copy a link.
- Context menus no longer close themselves a moment after opening. Any scrolling anywhere dismissed them, and the synced lyrics pane scrolls itself as the song plays.
- The back button restarts the track when you're more than a few seconds in, instead of jumping to the previous one. The player bar already did this; the arrow keys, the menu bar and the notch HUD now do it too. Double-click it to go back regardless.
- Your Stats shows top artists and top tracks as artwork rather than a list of thumbnails, and movement badges sit on the artwork instead of a column of dashes.
- The playlist you're listening to is marked in your library, and so is the folder holding it.
- Fixed the dock icon and menu bar going missing when the window opened.
- Fixed the right-hand panel sliding back over the visualizer after it had been collapsed.

## 1.4.14 (prompt)

- New DJ view, in the library panel next to Queue. Pick a playlist or a folder and it ranks what should play next against whatever is playing — on key, tempo and loudness — says why ("9B, one step round the wheel, and four BPM up"), and queues it. It'll read that out loud too, ducking the music under the voice.
- Steer it by typing: "something chill", "pick up the energy", "keep it in this key". It tells you what it understood, and tells you when it didn't.
- It only knows tracks this app has heard. Spotify stopped publishing key and tempo in 2024, so the app works them out by listening, and every list says how many of its tracks have been analysed — a short list is explained rather than mysterious.
- The EQ column now shows the key and tempo of what's playing, as a Camelot code.
- Key and tempo detection are much more accurate. Key was reading a fifth too high on a third of tracks, and tempo was latching onto off-beat subdivisions. Checked against 189 passages of real music with published key and tempo: key right 45% → 62%, tempo within 1 BPM 51% → 78%.
- Fixed tempo never being measured at all — the detector ran, but its output never reached the app.

## 1.4.13 (prompt)

- Playlist folders. Make folders, nest them, and drag playlists in or right-click one and pick "Move to folder". Spotify has no API for folders, so these live in this app and don't sync back to Spotify.
- "Import from Spotify" reads your existing folder structure from the Spotify desktop app on this Mac, so you don't have to file everything by hand. Spotify's own playlists — Blends, Daily Mixes — can't come with it, because third-party apps lost access to them; the import says how many it skipped.
- The app now remembers how each track sounds. AI Enhance used to spend 20 seconds measuring a track's tonal balance before it could correct it; a track you've heard before is now corrected from the downbeat. Settings -> Track memory, with a Clear button.
- New "Level-match tracks", which evens out loudness between tracks you've already heard, using the same BS.1770 standard the streaming services normalise with.
- Long playlist names no longer overprint the tiles either side of them in search results and the library.

## 1.4.12 (silent)

- Bigger playlist and Liked Songs cover art in the sidebar.

## 1.4.11 (silent)

- Fixed the "Suggested" tag appearing on tracks that are in the playlist you're playing, including ones you picked yourself.
- The play button on a playlist now shows Pause while that playlist is the thing playing.
- Bigger album art in the player bar.

## 1.4.10 (prompt)

- Fixed the app starting at almost no volume. Holding your output device at 100% was being offset by turning your system volume down, and that offset was re-applied on every launch until the slider was at the floor.
- Live may now be noticeably louder when you turn it on, which is the output cap actually being lifted. The menu bar slider covers the full range if it goes further than you want, and that stays put.
- The note in the output menu explaining the held level is shorter.

## 1.4.9 (prompt)

- Clicking a song no longer starts it. Hover a row and its number turns into a play button, or double-click anywhere on the row — the same as Spotify. Reading a list, right-clicking a track or dragging one to reorder no longer risks replacing what you're listening to.
- Search results still play on a single click, since picking one is the whole point of having searched.

## 1.4.8 (silent)

- The note explaining that your output device is being held at 100% now appears inside the output menu, instead of floating under it all the time. Opening the menu is where you'd look for it anyway.

## 1.4.7 (prompt)

- The update prompt is now part of the app instead of a macOS alert, and it lists what's in the release. The notes used to appear in a strip along the top, where longer ones were cut off mid-sentence.
- You can close the prompt and decide later — it stays under Settings → About.

## 1.4.6 (prompt)

- The playlist panel can now be folded away. The chevron in its header slides it off to the right and hands the whole window to the visualizer and EQ; a tab on the right edge brings it back. Your music, playlist and place in the list are untouched while it's closed.

## 1.4.5 (prompt)

- Skipping a version no longer makes Settings claim you're up to date. It now says the update is there and that you skipped it; "Check for updates" still brings it back.
- Small fixes can now install themselves. When a release is only bug fixes it downloads quietly and applies on your next quit — or while you're away from the Mac with nothing playing. It will never restart the app while audio is going, and anything bigger than a fix still asks first.

## 1.4.4

- Fixed "Report a bug" and "Send feedback" in Settings doing nothing when clicked.
- The reset confirmation now reads "Confirm" rather than "Really reset?".

## 1.4.3

- Fixed "Couldn't set output level" on AirPods and other Bluetooth headphones, which stopped 1.4.0's full-volume fix from working on them at all.
- Turning Live on no longer makes things suddenly louder. Your volume setting is moved onto the menu bar slider rather than simply raised, so the level stays where it was — the slider just works across its full range now.

## 1.4.2

- Update prompts now say what's new and what's fixed, instead of only a version number.

## 1.4.1

- Fixed the notch panel sometimes getting stuck open, floating above every app with no way to dismiss it.
- Rolls up the fixes from 1.3.1 and 1.4.0, which were published separately and left the update pointer on the older of the two.

## 1.4.0

- Live mode can now reach full volume: the output device is held at unity, so the macOS volume slider works across the whole range instead of topping out early.

## 1.3.1

- Closing the window now quits the app, the notch HUD included. It used to stay running in the menu bar and leave the panel on screen.

## 1.3.0

- **New: the Notch HUD.** Music controls that hang from the MacBook notch and stay on screen while you work in another app — artwork, the current lyric, a scrubber and transport. Turn it on under Settings. Note that it hides the Dock icon, which macOS requires for a panel to float over fullscreen apps.
- **Much faster visuals.** Bars, Mirror, Spectrum and Radial were re-drawing far more than they needed to and ran at 17–24 fps; they now hold 120. Nothing about how they look changed.
- The app measures your Mac on first run and picks a quality tier to match it, so weaker machines get fewer pixels rather than fewer frames.
- AI Enhance highlights every band it changes, instead of only some of them.
- Spotify: right-click a track to add it to a playlist, queue it or copy its link; playlists open at the top instead of keeping the previous scroll position; and there's a listening-stats view.
