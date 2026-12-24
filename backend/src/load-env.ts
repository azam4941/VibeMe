// Loads backend/.env (local development) into process.env. It must be the FIRST import in main.ts so the variables
// exist before any module reads them. On Render there is no .env file (the dashboard provides the variables): no-op.
import { config } from 'dotenv';

config({ quiet: true });
