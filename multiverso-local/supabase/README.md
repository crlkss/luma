# Supabase functions

`luma-curator` is a separate, read-only recommendation function. It ranks only
the public metadata candidates supplied by the app and returns their existing
catalog IDs. It does not write profile data or alter `luma-catalog`.

To activate Groq, add `GROQ_API_KEY` under Supabase Dashboard → Edge Function
Secrets (never as a `NEXT_PUBLIC_*`, app setting, APK resource, or checked-in
file), then deploy `luma-curator`. `GROQ_MODEL` is optional and defaults to
`openai/gpt-oss-20b`.
On Desktop, Web and Android, the chat sends the current question, a bounded
conversation, broad taste labels and public details of the selected candidates.
It does not upload the profile name or the viewing log. On Android TV, Shuffle
ranks regional candidates on the device. Both clients use the same taste and
catalog rules, so suggestions can continue when Groq is unavailable.

Deploy the function from `multiverso-local` with the Supabase CLI:

```sh
supabase functions deploy luma-curator
```
