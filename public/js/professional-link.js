const linkToken = window.location.hash.slice(1);
if (/^[A-Za-z0-9_-]{43}$/.test(linkToken)) {
  document.getElementById("access-token").value = linkToken;
  history.replaceState(null, "", window.location.pathname);
}
