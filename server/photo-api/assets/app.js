(() => {
  "use strict";

  const csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? "";
  const UPLOAD_CONCURRENCY = 2;

  // ── Helpers ────────────────────────────────────────────────────────────────

  async function action(name, data = {}, { query, body } = {}) {
    const url = `/actions/${name}${query ? `?${new URLSearchParams(query)}` : ""}`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "X-CSRF-Token": csrf,
        "Content-Type": body ? "application/octet-stream" : "application/json",
      },
      body: body ?? JSON.stringify(data),
    });
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* non-JSON error page */
    }
    if (!res.ok) throw Object.assign(new Error(json.error || `Request failed (${res.status})`), { status: res.status });
    return json;
  }

  let toastTimer;
  function toast(message, isError = false) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("is-error", isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), isError ? 6000 : 2500);
  }

  function formData(form) {
    const fd = new FormData(form);
    const data = Object.fromEntries(fd.entries());
    // Checkbox groups send every ticked value — and an empty list when none are ticked.
    form.querySelectorAll("[data-multi]").forEach((group) => {
      data[group.dataset.multi] = fd.getAll(group.dataset.multi);
    });
    return data;
  }

  document.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-add-tag]");
    if (!chip) return;
    const input = chip.closest("form")?.querySelector("[data-tags-input]");
    if (!input) return;
    const tags = input.value.split(",").map((t) => t.trim()).filter(Boolean);
    if (!tags.some((t) => t.toLowerCase() === chip.dataset.addTag.toLowerCase())) tags.push(chip.dataset.addTag);
    input.value = tags.join(", ");
    chip.remove();
  });

  function formatBytes(bytes) {
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) {
      bytes /= 1024;
      i++;
    }
    return `${bytes.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
  }

  // ── Dialogs & forms ────────────────────────────────────────────────────────

  document.addEventListener("click", (event) => {
    const opener = event.target.closest("[data-open-dialog]");
    if (opener) document.getElementById(opener.dataset.openDialog)?.showModal();
    const closer = event.target.closest("[data-close-dialog]");
    if (closer) closer.closest("dialog")?.close();
  });

  const formHandlers = {
    "album-create": (result) => (location.href = result.url),
    "album-update": (result) => {
      if (result.inviteError) {
        toast(`Saved, but ${result.inviteError}`, true);
        setTimeout(() => location.reload(), 4000);
        return;
      }
      if (result.invited) toast(`Saved · invite sent to ${result.invited} ${result.invited === 1 ? "person" : "people"}`);
      setTimeout(() => location.reload(), result.invited ? 1500 : 0);
    },
    "photo-update": (result, form) => {
      const card = document.querySelector(`[data-photo-id="${result.photo.id}"]`);
      if (card) {
        card.dataset.title = result.photo.title;
        card.dataset.alt = result.photo.alt;
        card.querySelector(".photo-name").textContent = result.photo.title || result.photo.original_name;
      }
      form.closest("dialog")?.close();
      toast("Saved");
    },
  };

  document.addEventListener("submit", async (event) => {
    const form = event.target.closest("form[data-action]");
    if (!form) return;
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit && (submit.disabled = true);
    try {
      const result = await action(form.dataset.action, formData(form));
      formHandlers[form.dataset.action]?.(result, form);
    } catch (err) {
      toast(err.message, true);
    } finally {
      submit && (submit.disabled = false);
    }
  });

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-album-delete]");
    if (!button) return;
    if (!confirm("Delete this album and all its photos (including the originals)? This can’t be undone.")) return;
    try {
      const result = await action("album-delete", { albumId: button.dataset.albumDelete });
      location.href = result.url;
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-album-invite]");
    if (!button) return;
    const locale = button.closest("form")?.querySelector('[name="invite_locale"]')?.value ?? "da";
    if (!confirm("Email the invite again to everyone this album is shared with?")) return;
    button.disabled = true;
    try {
      const result = await action("album-invite", { albumId: button.dataset.albumInvite, invite_locale: locale });
      toast(`Invite sent to ${result.invited} ${result.invited === 1 ? "person" : "people"}`);
    } catch (err) {
      toast(err.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-album-reset-links]");
    if (!button) return;
    if (!confirm("Make every image link of this album handed out so far stop working? People it’s shared with keep access through the site.")) return;
    button.disabled = true;
    try {
      await action("album-reset-links", { albumId: button.dataset.albumResetLinks });
      toast("Private links reset");
    } catch (err) {
      toast(err.message, true);
    } finally {
      button.disabled = false;
    }
  });

  // ── Thumbnails ─────────────────────────────────────────────────────────────

  // Sizes render on first request and the host caps concurrent PHP workers (HTTP 508),
  // so a busy page can drop a few thumbnails — retry those with backoff.
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !/\/(p|media)\/[a-f0-9]{16}\//.test(img.src)) return;
      const attempt = Number(img.dataset.retry || 0);
      if (attempt >= 5) return;
      img.dataset.retry = String(attempt + 1);
      setTimeout(() => {
        const url = new URL(img.src);
        url.searchParams.set("r", String(attempt + 1));
        img.src = url.toString();
      }, 1200 * 2 ** attempt + Math.random() * 800);
    },
    true,
  );

  // ── Album overview: search, visibility filter, year groups ─────────────────

  const filterBar = document.querySelector("[data-album-filter]");
  if (filterBar) {
    const search = filterBar.querySelector("[data-album-search]");
    const cards = [...document.querySelectorAll("[data-album-card]")];
    const groups = [...document.querySelectorAll("[data-year-group]")];
    const noResults = document.querySelector("[data-no-results]");
    const params = new URLSearchParams(location.search);

    search.value = params.get("q") ?? "";
    const initialVisibility = params.get("visibility") ?? "";
    filterBar.querySelectorAll('input[name="album-visibility"]').forEach((radio) => {
      radio.checked = radio.value === initialVisibility;
    });

    const apply = () => {
      const terms = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      const visibility = filterBar.querySelector('input[name="album-visibility"]:checked')?.value ?? "";
      let shown = 0;
      for (const card of cards) {
        const match =
          (!visibility || card.dataset.visibility === visibility) &&
          terms.every((term) => card.dataset.search.includes(term));
        card.hidden = !match;
        if (match) shown++;
      }
      for (const group of groups) {
        const count = group.querySelectorAll("[data-album-card]:not([hidden])").length;
        group.hidden = count === 0;
        group.querySelector("[data-year-count]").textContent = `${count} album${count === 1 ? "" : "s"}`;
        const link = document.querySelector(`[data-year-link="${group.dataset.yearGroup}"]`);
        if (link) {
          link.hidden = count === 0;
          link.querySelector(".muted").textContent = String(count);
        }
      }
      noResults.hidden = shown > 0;

      const next = new URLSearchParams(location.search);
      search.value ? next.set("q", search.value) : next.delete("q");
      visibility ? next.set("visibility", visibility) : next.delete("visibility");
      history.replaceState(null, "", `${location.pathname}${next.size ? `?${next}` : ""}${location.hash}`);
    };

    search.addEventListener("input", apply);
    filterBar.addEventListener("change", apply);
    document.addEventListener("keydown", (event) => {
      if (event.key === "/" && !event.target.closest("input, textarea, dialog")) {
        event.preventDefault();
        search.focus();
      }
      if (event.key === "Escape" && document.activeElement === search && search.value) {
        search.value = "";
        apply();
      }
    });
    apply();
  }

  // ── Photo editing ──────────────────────────────────────────────────────────

  const photoDialog = document.getElementById("photo-edit");
  let activeCard = null;

  function openPhoto(card) {
    activeCard = card;
    const form = photoDialog.querySelector("form");
    const id = card.dataset.photoId;
    form.photoId.value = id;
    form.title.value = card.dataset.title;
    form.alt.value = card.dataset.alt;
    photoDialog.querySelector(".photo-edit-name").textContent = card.dataset.name;
    photoDialog.querySelector(".photo-edit-meta").textContent = card.dataset.meta;
    photoDialog.querySelector(".photo-edit-preview").src = card.querySelector("img").src;
    photoDialog.querySelector('[data-photo-action="original"]').href = `/original/${id}`;
    photoDialog.showModal();
  }

  document.addEventListener("click", async (event) => {
    const trigger = event.target.closest("[data-photo-action]");
    if (!trigger) return;
    const kind = trigger.dataset.photoAction;

    if (kind === "edit") {
      openPhoto(trigger.closest(".photo-card"));
      return;
    }
    if (!activeCard || kind === "original") return;

    const albumId = document.getElementById("dropzone")?.dataset.albumId;
    const photoId = activeCard.dataset.photoId;
    try {
      if (kind === "cover") {
        await action("album-cover", { albumId, photoId });
        document.querySelectorAll(".photo-thumb .badge").forEach((b) => b.remove());
        activeCard.querySelector(".photo-thumb").insertAdjacentHTML("beforeend", '<span class="badge">Cover</span>');
        toast("Cover updated");
      }
      if (kind === "delete") {
        if (!confirm("Delete this photo, including the original file? This can’t be undone.")) return;
        await action("photo-delete", { photoId });
        activeCard.remove();
        photoDialog.close();
        toast("Photo deleted");
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  // ── Uploads ────────────────────────────────────────────────────────────────

  const dropzone = document.getElementById("dropzone");
  if (!dropzone) return;

  const albumId = dropzone.dataset.albumId;
  const queueEl = document.getElementById("upload-queue");
  const grid = document.getElementById("photo-grid");
  const fileInput = document.getElementById("file-input");
  const accepted = new Set(["image/jpeg", "image/png", "image/webp"]);
  const queue = [];
  let active = 0;

  function queueItem(file) {
    const li = document.createElement("li");
    li.className = "upload-item";
    li.innerHTML =
      '<span class="name"></span><span class="status">Waiting</span><button type="button" class="link-button retry" hidden>Retry</button><span class="progress"><span></span></span>';
    li.querySelector(".name").textContent = `${file.name} · ${formatBytes(file.size)}`;
    queueEl.append(li);
    return {
      setProgress: (fraction, label) => {
        li.querySelector(".progress span").style.width = `${Math.round(fraction * 100)}%`;
        li.querySelector(".status").textContent = label;
      },
      done: () => {
        li.classList.add("is-done");
        li.querySelector(".status").textContent = "Done";
        setTimeout(() => li.remove(), 2500);
      },
      fail: (message, onRetry) => {
        li.classList.add("is-error");
        li.querySelector(".status").textContent = message;
        if (!onRetry) return;
        const button = li.querySelector(".retry");
        button.hidden = false;
        button.onclick = () => {
          button.hidden = true;
          li.classList.remove("is-error");
          li.querySelector(".status").textContent = "Waiting";
          updateRetryAll();
          onRetry();
        };
        updateRetryAll();
      },
    };
  }

  // A failed entry keeps its uploadId and confirmed offset, so a retry resumes where it stopped.
  async function uploadFile(entry) {
    const { file, item } = entry;
    if (entry.uploadId) {
      try {
        await sendChunks(entry);
      } catch (err) {
        if (err.status !== 404) throw err;
        entry.uploadId = null; // The server dropped the partial upload (stale) — start over.
      }
    }
    if (!entry.uploadId) {
      Object.assign(entry, await action("upload-start", { albumId, name: file.name, size: file.size }), { offset: 0 });
      await sendChunks(entry);
    }
    item.setProgress(0.97, "Processing…");
    const { uploadId } = entry;
    entry.uploadId = null; // Finishing consumes the upload server-side, even when it fails.
    const result = await action("upload-finish", { uploadId });
    document.getElementById("grid-empty")?.remove();
    const template = document.createElement("template");
    template.innerHTML = result.html.trim();
    const card = template.content.firstElementChild;
    card.classList.add("is-new");
    grid.insertBefore(card, [...grid.children].find((other) => comparePhotos(card, other) < 0) ?? null);
    item.setProgress(1, "Done");
  }

  // Same order as album_photos(): by capture date, undated last, then by filename.
  function comparePhotos(a, b) {
    const [ta, tb] = [a.dataset.taken, b.dataset.taken];
    if (!ta !== !tb) return ta ? -1 : 1;
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.dataset.name < b.dataset.name ? -1 : a.dataset.name > b.dataset.name ? 1 : 0;
  }

  async function sendChunks(entry) {
    const { file, item, uploadId, chunkSize } = entry;
    while (entry.offset < file.size) {
      const chunk = file.slice(entry.offset, entry.offset + chunkSize);
      const { received } = await action("upload-chunk", {}, { query: { uploadId, offset: entry.offset }, body: chunk });
      if (received <= entry.offset) throw new Error("Server didn't accept the chunk");
      entry.offset = received;
      item.setProgress((received / file.size) * 0.95, `${Math.round((received / file.size) * 100)}%`);
    }
  }

  const retryAll = document.createElement("button");
  retryAll.type = "button";
  retryAll.className = "button button--small retry-all";
  retryAll.hidden = true;
  retryAll.addEventListener("click", () => queueEl.querySelectorAll(".retry:not([hidden])").forEach((b) => b.click()));
  queueEl.after(retryAll);

  function updateRetryAll() {
    const count = queueEl.querySelectorAll(".retry:not([hidden])").length;
    retryAll.hidden = count < 2;
    retryAll.textContent = `Retry ${count} failed uploads`;
  }

  function pump() {
    while (active < UPLOAD_CONCURRENCY && queue.length) {
      const entry = queue.shift();
      active++;
      uploadFile(entry)
        .then(() => entry.item.done())
        .catch((err) =>
          entry.item.fail(err.message, () => {
            queue.push(entry);
            pump();
          }),
        )
        .finally(() => {
          active--;
          pump();
        });
    }
  }

  function enqueue(files) {
    for (const file of files) {
      if (!accepted.has(file.type)) {
        queueItem(file).fail("Skipped — not JPEG, PNG or WebP");
        continue;
      }
      queue.push({ file, item: queueItem(file), uploadId: null, offset: 0 });
    }
    pump();
  }

  fileInput.addEventListener("change", () => {
    enqueue([...fileInput.files]);
    fileInput.value = "";
  });

  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    dragDepth++;
    dropzone.classList.add("is-over");
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropzone.classList.remove("is-over");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropzone.classList.remove("is-over");
    if (e.dataTransfer?.files.length) enqueue([...e.dataTransfer.files]);
  });

  window.addEventListener("beforeunload", (e) => {
    if (active || queue.length) e.preventDefault();
  });
})();
