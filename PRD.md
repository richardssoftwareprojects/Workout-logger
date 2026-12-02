# PRD: Workout Logger (v1)

**Status:** Agreed 2 December 2026

**Goal:** Quickly log any type of workout on your phone, and own the data.

**Platform:** A mobile web app for one person on one device. It works offline. A native app is planned for later.

## Logging flow

1. **Tap "Log a workout".** The date and time are captured immediately and can be edited.
2. **Check in.** Two free text boxes: physical state and mental state. Both can be skipped.
3. **Choose a workout.** Start empty or pick a saved one, such as "Monday Legs".
4. **Add exercises.** Pick from stored exercises or type a new one, which is remembered for next time.
5. **Log each exercise.**
   - **Strength:** reps and weight for each set, plus rest between sets. Sets are counted automatically and pre-filled from last time.
   - **Cardio, timed and other:** a text box (e.g. "levels 5-15") plus an optional numeric minutes field.
6. **Finish.** Optionally save the session as a named workout to reuse.

## Also in v1

- **Rest timer:** starts after each set, using the rest time set for that exercise. Browsers may not sound an alert while the phone is locked.
- **History:** view, edit and delete past workouts.
- **Progress:** a simple chart for each strength exercise.
- **CSV export:** for analysis, by date range. One row per strength set or other activity.
- **JSON backup and restore:** a complete copy, also usable to move data to the later native app.
- **kg/lb switch:** kg by default. Each weight is stored with its unit, so switching never changes old entries.

## Data and technology

- Data is stored only on the device, in the browser. There is no server or account. Clearing browser data erases it, so regular backups matter.
- Plain HTML, CSS and JavaScript, with no build step.
- Offline use and home-screen installation need the app to be hosted over HTTPS.

## Later

Native app, cloud sync, multiple devices, richer charts and wearables.

## v1 is done when

- Repeating a set takes one tap.
- Closing the app mid-workout loses nothing.
- It works offline after the first load.
- A year of data exports to a clean CSV.
- A JSON backup restores everything.
