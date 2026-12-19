# Supabase functions

`luma-curator` is a separate, read-only recommendation function. It ranks only
the public metadata candidates supplied by the app and returns their existing
catalog IDs. It does not write profile data or alter `luma-catalog`.

To activate Groq, add `GROQ_API_KEY` under Supabase Dashboard → Edge Function
Secrets (never as a `NEXT_PUBLIC_*`, app setting, APK resource, or checked-in
file), then deploy `luma-curator`. `GROQ_MODEL` is optional and defaults to
`openai/gpt-oss-20b`.
After deployment, the same button is available in the shared app on desktop,
web, Android, and Android TV. The app sends genre/type/decade aggregates, a
bounded list of candidates available in Mexico, and the question explicitly
submitted to Lumine, when present. It does not send profile names or the
viewed-title list. If Groq is unreachable, the app ranks the same regional
candidates locally.

Deploy the function from `multiverso-local` with the Supabase CLI:

```sh
supabase functions deploy luma-curator
```
