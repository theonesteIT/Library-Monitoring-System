import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://iievjkhbwlphuvdbnbhh.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_rrGEtwZ05iCeBaBcsBfhRw_KSUSsYyb';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
