/** Product styles for the sidebar entry, matching the official panel rows. */

const STYLE_ID = 'dsh-prisma-launcher-style'

const CSS = `
.dshPrismaNavRow {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  margin: 0 0 6px;
  border-radius: var(--dsw-radius-md, 10px);
}
.dshPrismaNavRow[data-wide='false'] {
  width: 36px;
  margin: 0 0 12px;
}
.dshPrismaOpen {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  min-height: 32px;
  padding: 5px 9px;
  border: 0;
  border-radius: var(--dsw-radius-md, 10px);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  text-align: start;
  cursor: pointer;
}
.dshPrismaNavRow[data-wide='false'] .dshPrismaOpen {
  flex: none;
  width: 36px;
  height: 36px;
  justify-content: center;
  padding: 0;
}
.dshPrismaOpen:hover,
.dshPrismaNavRow[data-active='true'] .dshPrismaOpen,
.dshPrismaOpen:focus-visible {
  background-color: var(--dsw-alias-interactive-bg-hover);
}
.dshPrismaOpen:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, #4c8dff);
  outline-offset: -2px;
}
.dshPrismaGlyph {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  color: var(--dsw-alias-label-primary);
}
.dshPrismaLabel {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshPrismaDot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #8a8f98;
}
.dshPrismaDot[data-status='starting'],
.dshPrismaDot[data-status='stopping'] {
  background: #d19a2a;
}
.dshPrismaDot[data-status='ready'] {
  background: #2f9e63;
}
.dshPrismaDot[data-status='failed'] {
  background: #d34b4b;
}
.dshPrismaNavRow[data-wide='false'] .dshPrismaDot {
  position: absolute;
  margin: -18px 0 0 18px;
  box-shadow: 0 0 0 2px var(--dsw-specific-sidebar-fill, #17181c);
}
.dshPrismaNavRow[data-wide='false'] .dshPrismaOpen {
  position: relative;
}
.dshPrismaToggle {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-md, 10px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8a8f98);
  cursor: pointer;
}
.dshPrismaToggle:hover,
.dshPrismaToggle:focus-visible {
  color: var(--dsw-alias-label-primary);
  background-color: var(--dsw-alias-interactive-bg-hover);
}
.dshPrismaToggle:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, #4c8dff);
  outline-offset: -2px;
}
.dshPrismaSshRow {
  display: inline-flex;
  gap: 6px;
  width: 100%;
  flex: none;
  align-items: center;
  justify-content: flex-start;
  min-height: 32px;
  margin: 0 0 10px;
  padding: 5px 9px;
  border: 0;
  border-radius: var(--dsw-radius-md, 10px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8a8f98);
  cursor: pointer;
  font: inherit;
}
.dshPrismaSshRow[data-wide='false'] {
  width: 36px;
  height: 36px;
  min-height: 0;
  margin: 0 0 12px;
  padding: 0;
  justify-content: center;
}
.dshPrismaSshRow:hover,
.dshPrismaSshRow:focus-visible {
  color: var(--dsw-alias-label-primary);
  background-color: var(--dsw-alias-interactive-bg-hover);
}
.dshPrismaSshRow:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-alias-state-business-primary, #4c8dff);
  outline-offset: -2px;
}
.dshPrismaSshGlyph {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
}
.dshPrismaSshLabel {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshPrismaSshLayer {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.dshPrismaSshBackdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: rgba(8, 10, 14, 0.58);
  backdrop-filter: blur(3px);
  cursor: default;
}
.dshPrismaSshDialog {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(680px, calc(100vw - 32px));
  max-height: min(820px, calc(100vh - 48px));
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  color: var(--dsw-alias-label-primary, #f3f4f6);
  box-shadow: 0 26px 80px rgba(0, 0, 0, 0.46);
  font: inherit;
}
.dshPrismaSshHeader {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 20px 22px 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
}
.dshPrismaSshHeaderIcon {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}
.dshPrismaSshHeader > div {
  flex: 1;
  min-width: 0;
}
.dshPrismaSshHeader h2 {
  margin: 0;
  font-size: 18px;
  line-height: 1.35;
  font-weight: 650;
}
.dshPrismaSshHeader p {
  margin: 3px 0 0;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 13px;
  line-height: 1.5;
}
.dshPrismaSshClose {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  cursor: pointer;
}
.dshPrismaSshClose:hover,
.dshPrismaSshClose:focus-visible {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}
.dshPrismaSshCurrent {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 22px 0;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.07));
}
.dshPrismaSshCurrentDot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #8a8f98;
}
.dshPrismaSshCurrent[data-connected='true'] .dshPrismaSshCurrentDot {
  background: #2f9e63;
}
.dshPrismaSshCurrent strong {
  display: block;
  font-size: 13px;
  line-height: 1.35;
  font-weight: 600;
}
.dshPrismaSshCurrent small {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 12px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshPrismaSshNotice {
  margin: 12px 22px 0;
  padding: 9px 11px;
  border: 1px solid rgba(211, 75, 75, 0.36);
  border-radius: 9px;
  background: rgba(211, 75, 75, 0.12);
  color: var(--dsw-alias-state-error-primary, #c0392b);
  font-size: 13px;
  line-height: 1.5;
}
.dshPrismaSshScroll {
  min-height: 0;
  overflow: auto;
  padding: 16px 22px 4px;
}
.dshPrismaSshSection {
  padding: 0 0 16px;
}
.dshPrismaSshSection + .dshPrismaSshSection {
  padding-top: 16px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.18));
}
.dshPrismaSshSection h3 {
  margin: 0 0 11px;
  font-size: 14px;
  line-height: 1.4;
  font-weight: 650;
}
.dshPrismaSshSectionHint {
  margin: -5px 0 12px;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 12px;
  line-height: 1.5;
}
.dshPrismaSshGrid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}
.dshPrismaSshWide {
  grid-column: 1 / -1;
}
.dshPrismaSshPort {
  max-width: 170px;
}
.dshPrismaSshField {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 12px;
  line-height: 1.35;
}
.dshPrismaSshField > span,
.dshPrismaSshAuth > span {
  font-weight: 550;
}
.dshPrismaSshField input {
  width: 100%;
  min-width: 0;
  height: 34px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: 8px;
  outline: none;
  background: var(--dsw-alias-bg-layer-2, #f5f6f8);
  color: var(--dsw-alias-label-primary, #f3f4f6);
  font: inherit;
  font-size: 13px;
}
.dshPrismaSshField input:focus {
  border-color: var(--dsw-alias-state-business-primary, #4c8dff);
  box-shadow: 0 0 0 2px rgba(76, 141, 255, 0.18);
}
.dshPrismaSshField small {
  color: var(--dsw-alias-label-tertiary, #7f848d);
  font-size: 11px;
  line-height: 1.4;
}
.dshPrismaSshAuth {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px 0;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 12px;
}
.dshPrismaSshAuth > span {
  margin-right: 2px;
}
.dshPrismaSshAuth label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  border-radius: 999px;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  cursor: pointer;
}
.dshPrismaSshAuth label[data-selected='true'] {
  border-color: var(--dsw-alias-state-business-primary, #4c8dff);
  background: rgba(76, 141, 255, 0.12);
  color: var(--dsw-alias-label-primary, #f3f4f6);
}
.dshPrismaSshAuth input {
  margin: 0;
}
.dshPrismaSshKeyBlock {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 12px;
}
.dshPrismaSshKeyRow {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.dshPrismaSshFileButton {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 7px 11px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.07));
  color: var(--dsw-alias-label-primary, #f3f4f6);
  font-size: 12px;
  cursor: pointer;
}
.dshPrismaSshFileButton:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}
.dshPrismaSshFileButton input {
  display: none;
}
.dshPrismaSshKeyName {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshPrismaSshCheck {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 12px;
  color: var(--dsw-alias-label-secondary, #a1a5ad);
  font-size: 12px;
}
.dshPrismaSshCheck input {
  margin: 0;
}
.dshPrismaSshFooter {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 22px 18px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
}
.dshPrismaSshSpacer {
  flex: 1;
}
.dshPrismaSshFooter button {
  height: 34px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
}
.dshPrismaSshFooter button:disabled {
  cursor: default;
  opacity: 0.58;
}
.dshPrismaSshCancel {
  border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.26)) !important;
  background: transparent;
  color: var(--dsw-alias-label-primary, #f3f4f6);
}
.dshPrismaSshConnect {
  background: var(--dsw-alias-state-business-primary, #4c8dff);
  color: #fff;
}
.dshPrismaSshDanger {
  padding: 0 !important;
  background: transparent;
  color: var(--dsw-alias-state-error-primary, #c0392b);
}
.dshPrismaSshQuiet {
  padding: 0 !important;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #9aa0a6);
}
@media (max-width: 620px) {
  .dshPrismaSshLayer {
    padding: 12px;
  }
  .dshPrismaSshDialog {
    max-height: calc(100vh - 24px);
  }
  .dshPrismaSshGrid {
    grid-template-columns: minmax(0, 1fr);
  }
  .dshPrismaSshWide {
    grid-column: auto;
  }
  .dshPrismaSshPort {
    max-width: none;
  }
}
`

/** Install the entry's styles once and return their disposer. */
export function installPrismaStyles(): () => void {
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) {
    return () => {
      // Another live registration owns the shared sheet.
    }
  }
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  return () => {
    if (style.isConnected) style.remove()
  }
}
