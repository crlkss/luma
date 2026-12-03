if (typeof Intl === "undefined") {
    globalThis.Intl = {DisplayNames: function () { this.of = function () { return undefined; }; }};
}
if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, "at", {
        value: function (index) { return this[index < 0 ? this.length + index : index]; },
    });
}
if (typeof URLSearchParams === "undefined") {
    globalThis.URLSearchParams = function (value) {
        this.entries = value instanceof URLSearchParams ? value.entries.slice() : [];
    };
    URLSearchParams.prototype.set = function (key, value) {
        this.delete(key);
        this.entries.push([key, value]);
    };
    URLSearchParams.prototype.delete = function (key) {
        this.entries = this.entries.filter(function (entry) { return entry[0] !== key; });
    };
    URLSearchParams.prototype.toString = function () {
        return this.entries.map(function (entry) { return entry.map(encodeURIComponent).join("="); }).join("&");
    };
}
