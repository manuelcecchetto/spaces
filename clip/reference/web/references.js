// Nothing from the source becomes markup, a request, or an instruction.
spaces.data.follow(spaces.space + "/web-clips", value => {
  const list = document.querySelector("main")
  list.replaceChildren()
  if (!value?.length) list.textContent = "Save a selection here with Clip to Spaces."
  for (const clip of [...(value || [])].reverse()) {
    const row = document.createElement("article")
    const note = document.createElement("p")
    note.textContent = clip.note
    if (clip.note) row.append(note)
    if (clip.kind === "text") {
      const quote = document.createElement("blockquote")
      quote.textContent = clip.material
      row.append(quote)
    } else if (/^uploads\/[a-f0-9]{8}-clip-[a-f0-9-]{36}\.png$/.test(clip.material)) {
      const img = document.createElement("img")
      img.src = spaces.files.url(clip.material)
      row.append(img)
    }
    const source = document.createElement("footer")
    source.textContent = clip.url + "\n" + new Date(clip.at).toLocaleString() + (clip.tag ? " · " + clip.tag : "")
    row.append(source)
    list.append(row)
  }
})
