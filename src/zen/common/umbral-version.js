// The version comes from the browser's URL formatter, not page markup.
const version = new URLSearchParams(location.search).get("v");
if (version && /^[\w.+-]{1,64}$/.test(version) && version !== "%VERSION%") {
  document.getElementById("version").textContent = `Versión ${version}`;
}
