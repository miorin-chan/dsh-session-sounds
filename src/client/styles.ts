export const styles = `
.dsh-sounds-controls, .dsh-sounds-field {
  display: flex;
  align-items: center;
  min-width: 0;
}
.dsh-sounds-controls {
  width: clamp(208px, 44cqi, 264px);
  gap: 4px;
}
.dsh-sounds-field {
  flex: 1;
  border-radius: var(--dsw-radius-sm, 8px);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, .5px) var(--dsw-alias-border-l3);
}
.dsh-sounds-controls .knobs-link-button {
  box-shadow: none;
  padding: 0;
}
.dsh-sounds-controls button.knobs-link-button {
  flex: none;
  width: 28px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-sounds-controls button svg { width: 15px; height: 15px; }
.dsh-sounds-field button.knobs-link-button {
  width: 32px;
  border-start-end-radius: 0;
  border-end-end-radius: 0;
}
.dsh-sounds-field button.knobs-link-button[data-playing] {
  color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
}
.dsh-sounds-choice {
  position: relative;
  flex: 1;
  min-width: 0;
}
.dsh-sounds-choice::before {
  content: '';
  position: absolute;
  inset-block: 25%;
  inset-inline-start: 0;
  border-inline-start: .5px solid var(--dsw-alias-border-l2);
  pointer-events: none;
}
.dsh-sounds-choice select.knobs-link-button {
  appearance: none;
  display: block;
  width: 100%;
  padding-inline: 10px 28px;
  border-start-start-radius: 0;
  border-end-start-radius: 0;
  text-overflow: ellipsis;
}
.dsh-sounds-choice svg {
  position: absolute;
  inset-inline-end: 9px;
  inset-block: 0;
  margin-block: auto;
  pointer-events: none;
  color: var(--dsw-alias-label-secondary);
}
.dsh-sounds-controls .knobs-link-button:disabled, .dsh-sounds-targets .knobs-link-button:disabled {
  cursor: default;
  background: transparent;
}
.dsh-sounds-controls button:disabled, .dsh-sounds-targets button:disabled { opacity: .4; }
.dsh-sounds-note {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.dsh-sounds-import summary {
  display: flex;
  align-items: center;
  width: fit-content;
  min-height: 28px;
  gap: 6px;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  border-radius: var(--dsw-radius-sm, 8px);
  font-size: 12px;
  line-height: 18px;
  list-style: none;
}
.dsh-sounds-import summary::-webkit-details-marker { display: none; }
.dsh-sounds-import:not([open]) summary svg { transform: rotate(-90deg); }
.dsh-sounds-import summary:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 2px;
}
.dsh-sounds-targets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-block: 8px;
}
.dsh-sounds-targets button.knobs-link-button {
  height: auto;
  min-height: 28px;
  padding-block: 4px;
  white-space: normal;
  overflow-wrap: anywhere;
}
@media (hover: hover) {
  .dsh-sounds-import summary:hover, .dsh-sounds-controls button.knobs-link-button:hover:enabled:not([data-playing]) {
    color: var(--dsw-alias-label-primary);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .dsh-sounds-spinner { animation: dsh-sounds-spin .9s linear infinite; }
}
@keyframes dsh-sounds-spin { to { transform: rotate(360deg); } }
@container (max-width: 440px) {
  .dsh-sounds-controls { width: 100%; }
}
@media (pointer: coarse) {
  .dsh-sounds-controls .knobs-link-button, .dsh-sounds-import summary, .dsh-sounds-targets button.knobs-link-button { min-height: 36px; }
  .dsh-sounds-controls button.knobs-link-button { width: 36px; }
  .dsh-sounds-choice select.knobs-link-button { font-size: 16px; }
}
`
