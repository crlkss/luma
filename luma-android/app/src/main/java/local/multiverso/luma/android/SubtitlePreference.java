package local.multiverso.luma.android;

import java.util.Locale;

/** Matches embedded subtitle language tags against the user's ordered preferences. */
final class SubtitlePreference {
    private SubtitlePreference() {}

    static String normalize(String language) {
        if (language == null) return "";
        String normalized = language.trim().replace('_', '-').toLowerCase(Locale.ROOT);
        if (normalized.equals("und") || normalized.equals("unknown") || normalized.equals("undefined")) return "";
        return normalized;
    }

    static int rank(String[] preferences, String language) {
        String candidate = normalize(language);
        if (candidate.isEmpty() || preferences == null) return Integer.MAX_VALUE;
        int best = Integer.MAX_VALUE;
        for (int index = 0; index < preferences.length; index++) {
            String preferred = normalize(preferences[index]);
            if (preferred.isEmpty()) continue;
            if (candidate.equals(preferred)) best = Math.min(best, index * 3);
            else if (isBaseLanguage(preferred, candidate)) best = Math.min(best, index * 3 + 1);
        }
        return best;
    }

    private static boolean isBaseLanguage(String preferred, String candidate) {
        return !preferred.contains("-") && candidate.startsWith(preferred + "-")
            || !candidate.contains("-") && preferred.startsWith(candidate + "-");
    }
}
