import { Media, Platform } from "./types";
export const playbackExample:Media={
  id:1_000_000_000_001,
  type:"movie",
  title:"Flor · Prueba de reproducción",
  overview:"Clip de ejemplo en MP4 del catálogo CC0 de MDN, disponible sin cuenta.",
  poster:"",
  backdrop:"",
  year:"",
  rating:0,
};
export const playbackExampleUrl="https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

const img = (p: string) => `https://image.tmdb.org/t/p/original${p}`;
// Editorial fixtures for interface study. They are not live availability claims.
export const demo: Media[] = [
  {
    id: 66732,
    type: "tv",
    title: "Stranger Things",
    platform: "netflix",
    year: "2016",
    rating: 8.6,
    overview:
      "Un pequeño pueblo. Una desaparición. Un misterio que abre la puerta a otro mundo.",
    poster: img("/uOOtwVbSr4QDjAGIifLDwpb2Pdl.jpg"),
    backdrop: img("/56v2KjBlU4XaOv9rVYEQypROD7P.jpg"),
  },
  {
    id: 119051,
    type: "tv",
    title: "Merlina",
    platform: "netflix",
    year: "2022",
    rating: 8.4,
    overview:
      "Inteligente, sarcástica y un poco muerta por dentro. Merlina Addams investiga un misterio en la Academia Nunca Más.",
    poster: img("/9PFonBhy4cQy7Jz20NpMygczOkv.jpg"),
    backdrop: img("/iHSwvRVsRyxpX7FE7GbviaDvgGZ.jpg"),
  },
  {
    id: 93405,
    type: "tv",
    title: "El juego del calamar",
    platform: "netflix",
    year: "2021",
    rating: 7.9,
    overview:
      "Una invitación a un juego en el que cada decisión tiene consecuencias.",
    poster: img("/dDlEmu3EZ0Pgg93K2SVNLCjCSvE.jpg"),
    backdrop: img("/dDlEmu3EZ0Pgg93K2SVNLCjCSvE.jpg"),
  },
  {
    id: 82856,
    type: "tv",
    title: "The Mandalorian",
    platform: "disney",
    year: "2019",
    rating: 8.4,
    overview:
      "En los confines de la galaxia, un cazarrecompensas solitario encuentra una razón para cambiar su destino.",
    poster: img("/sWgBv7LV2PRoQgkxwlibdGXKz1S.jpg"),
    backdrop: img("/9ijMGlJKqcslswWUzTEwScm82Gs.jpg"),
  },
  {
    id: 84958,
    type: "tv",
    title: "Loki",
    platform: "disney",
    year: "2021",
    rating: 8.2,
    overview:
      "El dios de las mentiras se aventura más allá del tiempo y el espacio.",
    poster: img("/voHUmluYmKyleFkTu3lOXQG702u.jpg"),
    backdrop: img("/q3jHCb4dMfYF6ojikKuHd6LscxC.jpg"),
  },
  {
    id: 508943,
    type: "movie",
    title: "Luca",
    platform: "disney",
    year: "2021",
    rating: 7.8,
    overview:
      "Un verano inolvidable en la Riviera italiana, lleno de amistad, descubrimientos y un secreto.",
    poster: img("/jTswp6KyDYKtvC52GbHagrZbGvD.jpg"),
    backdrop: img("/620hnMVLu6RSZW6a5rwO8gqpt0t.jpg"),
  },
  {
    id: 76479,
    type: "tv",
    title: "The Boys",
    platform: "prime",
    year: "2019",
    rating: 8.5,
    overview:
      "Un grupo de vigilantes se propone desenmascarar a los superhéroes que abusan de sus poderes.",
    poster: img("/2zmTngn1tYC1AvfnrFLhxeD82hz.jpg"),
    backdrop: img("/7cqKGQMnNabzOpi7qaIgZvQ7NGV.jpg"),
  },
  {
    id: 106379,
    type: "tv",
    title: "Fallout",
    platform: "prime",
    year: "2024",
    rating: 8.2,
    overview:
      "Doscientos años después del apocalipsis, una habitante de un refugio descubre el mundo de la superficie.",
    poster: img("/AnsSKR9LuK0T9bAOcPVA3PUvyzx.jpg"),
    backdrop: img("/AnsSKR9LuK0T9bAOcPVA3PUvyzx.jpg"),
  },
  {
    id: 94997,
    type: "tv",
    title: "La casa del dragón",
    platform: "hbo",
    year: "2022",
    rating: 8.3,
    overview:
      "El fuego de una dinastía. Una lucha por el trono que cambiará los Siete Reinos para siempre.",
    poster: img("/7QMsOTMUswlwxJP0rTTZfmz2tX2.jpg"),
    backdrop: img("/etj8E2o0Bud0HkONVQPjyCkIvpv.jpg"),
  },
  {
    id: 100088,
    type: "tv",
    title: "The Last of Us",
    platform: "hbo",
    year: "2023",
    rating: 8.6,
    overview:
      "Joel y Ellie atraviesan un país transformado en un viaje donde la esperanza es lo más difícil de conservar.",
    poster: img("/uKvVjHNqB5VmOrdxqAt2F7J78ED.jpg"),
    backdrop: img("/uDgy6hyPd82kOHh6I95FLtLnj6p.jpg"),
  },
  {
    id: 118357,
    type: "tv",
    title: "1883",
    platform: "paramount",
    year: "2021",
    rating: 8.3,
    overview:
      "Una familia emprende un viaje hacia el oeste en busca de un nuevo futuro.",
    poster: "",
    backdrop: "",
  },
  {
    id: 575264,
    type: "movie",
    title: "Misión: Imposible — Sentencia mortal",
    platform: "paramount",
    year: "2023",
    rating: 7.5,
    overview:
      "Ethan Hunt y su equipo se embarcan en una misión que pone en juego el futuro.",
    poster: img("/NNxYkU70HPurnNCSiCjYAmacwm.jpg"),
    backdrop: img("/NNxYkU70HPurnNCSiCjYAmacwm.jpg"),
  },
];
export function demoFor(platform: Platform, type?: string) {
  return demo.filter(
    (x) => x.platform === platform && (!type || x.type === type),
  );
}

const demoGenres: Record<number, number[]> = {
  66732: [18, 10765],
  119051: [35, 9648, 10765],
  93405: [18, 10759],
  82856: [10759, 10765],
  84958: [18, 10765],
  508943: [16, 10751],
  76479: [10759, 10765],
  106379: [10759, 10765],
  94997: [18, 10765],
  100088: [18, 10765],
  118357: [18, 37],
  575264: [28, 53],
};
const demoBrands: Record<number, string[]> = {
  82856: ["STAR WARS"],
  84958: ["MARVEL"],
  508943: ["Disney", "PIXAR"],
  94997: ["HBO", "Warner Bros."],
  100088: ["HBO"],
  118357: ["Paramount+ Originals"],
  575264: ["Paramount+ Originals"],
};
for (const m of demo) {
  m.genres = demoGenres[m.id];
  m.brands = demoBrands[m.id] || [];
}
