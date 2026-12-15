import { h } from "../dom.ts";

export function commentForm(onSubmit: (text: string) => void, onCancel: () => void) {
  const input = h("textarea", {
    class: "comment-input",
    rows: "2",
    "aria-label": "Comment for the agent",
    placeholder: "A note for the agent, like: too wordy, use the 2025 number",
  });
  const submit = () => {
    const text = input.value.trim();
    if (text) onSubmit(text);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  });
  const form = h(
    "div",
    { class: "comment-form" },
    input,
    h(
      "div",
      { class: "comment-form-row" },
      h("span", { class: "composer-hint" }, "The agent sees it with your next message"),
      h("button", { class: "btn quiet small", onclick: onCancel }, "Cancel"),
      h("button", { class: "btn primary small", onclick: submit }, "Add comment"),
    ),
  );
  return form;
}
