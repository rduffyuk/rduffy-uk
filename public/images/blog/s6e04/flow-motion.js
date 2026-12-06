for (const figure of document.querySelectorAll(".s6e04-flow")) {
  const button = figure.querySelector("[data-flow-motion]");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  function updateMotion() {
    const paused = figure.classList.contains("paused");
    button.disabled = reducedMotion.matches;
    button.setAttribute("aria-pressed", String(paused || reducedMotion.matches));
    button.textContent = reducedMotion.matches ? "Motion reduced" : paused ? "Play motion" : "Pause motion";
  }
  button.hidden = false;
  updateMotion();
  reducedMotion.addEventListener("change", updateMotion);
  button.addEventListener("click", () => {
    figure.classList.toggle("paused");
    updateMotion();
  });
}
for (const glossary of document.querySelectorAll("[data-glossary]")) {
  const label = glossary.querySelector("[data-search]");
  const input = label.querySelector("input");
  const status = glossary.querySelector("[role=status]");
  const terms = [...glossary.querySelectorAll(".term")];
  label.hidden = false;
  function filterTerms() {
    let count = 0;
    for (const term of terms) {
      term.hidden = !term.textContent.toLowerCase().includes(input.value.trim().toLowerCase());
      count += Number(!term.hidden);
    }
    status.textContent = String(count) + " terms";
  }
  filterTerms();
  input.addEventListener("input", filterTerms);
  label.querySelector("[data-clear]").addEventListener("click", () => {
    input.value = "";
    filterTerms();
    input.focus();
  });
}
