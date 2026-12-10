// Some Fire OS releases ship a WebView older than the bundled UI's JavaScript APIs.
if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, "at", {
        configurable: true, writable: true,
        value(this: unknown[], index: number) {
            const offset = Math.trunc(Number(index) || 0);
            const position = offset < 0 ? this.length + offset : offset;
            return position >= 0 && position < this.length ? this[position] : undefined;
        },
    });
}

if (typeof crypto.randomUUID !== "function") {
    Object.defineProperty(crypto, "randomUUID", {
        value() {
            const bytes = crypto.getRandomValues(new Uint8Array(16));
            bytes[6] = (bytes[6] & 15) | 64;
            bytes[8] = (bytes[8] & 63) | 128;
            const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
            return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
        },
    });
}
