import {Plus} from "lucide-react";
import {platforms,type Media} from "@/lib/types";
import {Shelf} from "../Primitives";
import Modal from "./Modal";
import {api} from "./client";

type Props={
  web:boolean;
  library:Media[];
  close:()=>void;
  onOpen:(media:Media)=>void;
  loadState:()=>Promise<unknown>;
  notify:(message:string)=>void;
};

export default function LibraryModal({web,library,close,onOpen,loadState,notify}:Props){
  return (
    <Modal title="Mi biblioteca" close={close} wide>
      <div className="library-content">
        {library.length > 0 ? (
          <Shelf
            title={web?"Cine abierto y videos propios":"Videos propios"}
            items={library}
            onOpen={onOpen}
          />
        ) : (
          <p className="muted">
            Tu biblioteca está lista para su primer video.
          </p>
        )}
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            try {
              await api("library", {
                title: f.get("title"),
                url: f.get("url"),
                subtitle: f.get("subtitle") || undefined,
                authorized: f.get("authorized") === "on",
                platform: f.get("platform") || undefined,
              });
              await loadState();
              notify("Video añadido a tu biblioteca");
              form.reset();
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        >
          <h3>Agregar un video autorizado</h3>
          <div className="form-row">
            <label>
              Título
              <input
                name="title"
                required
                placeholder="Mi película, viaje o cortometraje"
              />
            </label>
            <label>
              Experiencia
              <select name="platform">
                <option value="">Biblioteca personal</option>
                {platforms.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            URL del video, HLS o DASH
            <input
              name="url"
              type="url"
              required
              placeholder="https://mi-servidor/video.m3u8"
            />
          </label>
          <label>
            Subtítulos WebVTT (opcional)
            <input
              name="subtitle"
              type="url"
              placeholder="https://mi-servidor/subtitulos.vtt"
            />
          </label>
          <label className="checkbox">
            <input name="authorized" type="checkbox" required />
            Tengo autorización para reproducir este contenido.
          </label>
          <button className="primary">
            <Plus size={18} /> Agregar video
          </button>
        </form>
        <p className="muted">
          El servidor de video debe permitir CORS. Para archivos de tu
          equipo, sírvelos desde un servidor multimedia accesible.
        </p>
        <button
          className="text-button"
          onClick={async () => {
            try {
              await api("library", {
                title: "Big Buck Bunny · muestra abierta",
                url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
                authorized: true,
              });
              await loadState();
              notify("Muestra abierta añadida");
            } catch (e) {
              notify((e as Error).message);
            }
          }}
        >
          Añadir Big Buck Bunny para probar el reproductor
        </button>
      </div>
    </Modal>
  );
}
