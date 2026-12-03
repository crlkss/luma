const aliases = Object.fromEntries(
  Object.entries({
    es: "spa esp", en: "eng", ja: "jpn", ko: "kor", ru: "rus", fr: "fra fre", de: "deu ger",
    it: "ita", pt: "por", zh: "zho chi cmn", ar: "ara", nl: "nld dut", sv: "swe", fi: "fin",
    nb: "nob", no: "nor", da: "dan", pl: "pol", tr: "tur", uk: "ukr", he: "heb iw",
    cs: "ces cze", el: "ell gre", hu: "hun", ro: "ron rum", id: "ind in", hi: "hin",
    et: "est", hr: "hrv", is: "isl ice", th: "tha", vi: "vie", ca: "cat", fa: "fas per",
  }).flatMap(([code, keys]) => keys.split(" ").map(key => [key, code]))
);
const names = new Intl.DisplayNames(["es"], { type: "language", fallback: "none" });

const latinRegions = new Set("419 la mx ar bo cl co cr cu do ec gt hn ni pa pe pr py sv uy ve".split(" "));
const latinFlags = /🇲🇽|🇦🇷|🇧🇴|🇨🇱|🇨🇴|🇨🇷|🇨🇺|🇩🇴|🇪🇨|🇬🇹|🇭🇳|🇳🇮|🇵🇦|🇵🇪|🇵🇷|🇵🇾|🇸🇻|🇺🇾|🇻🇪/u;

function trackLanguage(language, title = "") {
  const [code, ...regions] = String(language || "").trim().toLowerCase().replace(/_/g, "-").split("-");
  const base = aliases[code] || code;
  const normalize = value => String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const label = `${normalize(title)} ${normalize(language||'')}`;
  if (base === "es" || !base || ["und","mul","zxx","mis"].includes(base) || !/^[a-z]{2,3}$/.test(base)) {
    if (base === "es" && latinRegions.has(regions[0])) return "es-419";
    if (base === "es" && regions[0] === "es") return "es-ES";
    const latin = /\b(?:latin[ ._-]+(?:america(?:n)?|spanish)|latino(?:america(?:no)?)?|latam|mexic[oa])\b|\b(?:es|esp|spa|spanish|espanol)[ ._-]+(?:lat|la|419|mx)\b/.test(label);
    const spain = /\b(?:castellano|espana|iberico|castilian|spain|es[ ._-]es)\b/.test(label);
    const latinFlag = latinFlags.test(label), spainFlag = label.includes("🇪🇸");
    if (latin !== spain) return latin ? "es-419" : "es-ES";
    if (!latin && latinFlag !== spainFlag) return latinFlag ? "es-419" : "es-ES";
    if (base === "es" || latin || latinFlag || spainFlag || /\b(?:spanish|espanol|spa|esp)\b/.test(label) || /^es$/i.test(title.trim())) return "es";
  }
  if (/^[a-z]{2,3}$/.test(base) && !["und","mul","zxx","mis"].includes(base)) return base;
  const inferred = Object.entries({en:/\b(?:english|ingles)\b/, ja:/\b(?:japanese|japones)\b/,
    ru:/\b(?:russian|ruso)\b/, ko:/\b(?:korean|coreano)\b/, fr:/\b(?:french|frances)\b/})
    .find(([,pattern])=>pattern.test(label));
  return inferred?.[0] || "und";
}

function trackLabel(code) {
  if (code === "es-419") return "Esp. Lat.";
  if (code === "es-ES") return "Esp. España";
  if (code === "und") return "Sin identificar";
  let name;
  try { name = names.of(code); } catch { return "Sin identificar"; }
  return name ? name[0].toLocaleUpperCase("es") + name.slice(1) : "Sin identificar";
}

function trackLanguagePriority(requested, actual) {
  if (requested === actual) return 2;
  const regional = code => code === "es-419" || code === "es-ES";
  if ((requested === "es" && regional(actual)) || (actual === "es" && regional(requested))) return 1;
  return 0;
}

function matchesTrackLanguage(requested, actual) {
  return trackLanguagePriority(requested, actual) > 0;
}

module.exports = { trackLanguage, trackLabel, trackLanguagePriority, matchesTrackLanguage };
