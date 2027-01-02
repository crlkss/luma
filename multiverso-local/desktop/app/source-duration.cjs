const TOO_SHORT_MESSAGE = "La fuente devolvió un clip de aviso en lugar del título.";

// Metadata can be absent or non-finite for live streams and unsupported containers.
function isShortSource(duration, expectedDuration, live = false) {
  return !live && Number.isFinite(duration) && duration > 0 && duration < 60 &&
    !(Number.isFinite(expectedDuration) && expectedDuration > 0 && expectedDuration <= 60);
}

function expectedDuration(media) {
  const minutes = media?.type === "tv" ? media.playbackEpisode?.runtime ?? media.runtime : media?.runtime;
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : undefined;
}

module.exports = {isShortSource, expectedDuration, TOO_SHORT_MESSAGE};
