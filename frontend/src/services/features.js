/* Switches for whole features.

   DRIVING_MODE: the hands-free voice screen (/drive), the Talk button, the
   Azure voice, the AI answers and the automatic switch when driving.
   Hidden from every user on Dec 19 2026 at Troy's request: for now he wants no
   voice activation or conversation between the app and the driver, parked or
   driving. The code is kept so it can come back: set this to true, and set
   DRIVING_MODE=on in Render's Environment for the server side. */
export const DRIVING_MODE = false;
