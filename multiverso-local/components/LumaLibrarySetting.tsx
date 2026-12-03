import coverage from "../media-library/coverage.json";

const number = new Intl.NumberFormat("es-MX");
const dateFormat = new Intl.DateTimeFormat("es-MX", {dateStyle: "long", timeZone: "UTC"});

export default function LumaLibrarySetting() {
  const total = coverage.movies.total + coverage.series.total;
  const covered = coverage.movies.covered + coverage.series.covered;
  const date = dateFormat.format(new Date(`${coverage.date}T00:00:00Z`));
  return <>
    <h3>Cobertura del catálogo</h3>
    <div className="settings-summary library-summary">
      <div><strong>{number.format(total)}</strong><span>Títulos indexados</span></div>
      <div><strong>{number.format(covered)}</strong><span>Con vídeo en Biblioteca HTTPS</span></div>
      <div><strong>{number.format(total - covered)}</strong><span>Por cubrir en Biblioteca HTTPS</span></div>
    </div>
    <p className="muted">
      Películas con vídeo: {number.format(coverage.movies.covered)} de {number.format(coverage.movies.total)}.
      {" "}Series con al menos un episodio: {number.format(coverage.series.covered)} de {number.format(coverage.series.total)}.
      {" "}Episodios indexados con vídeo: {number.format(coverage.episodes)}.
    </p>
    <p className="muted">Datos de TMDB del {date}. El anime cuenta como película o serie según su formato.
      Las demás fuentes se consultan al reproducir.</p>
  </>;
}
