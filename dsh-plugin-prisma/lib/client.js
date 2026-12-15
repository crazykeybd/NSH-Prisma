window.__ModuleLoader__.load({
	id: "dsh-plugin-prisma",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let _deepseek_ai_dsh_client_store = require("@deepseek-ai/dsh-client-store");
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_dom = require("react-dom");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/api.ts
		const BASE = "/api/desktop-next/prisma";
		function withWorkspace(path, workspace) {
			const value = workspace?.trim();
			return value === void 0 || value === "" ? path : `${path}?workspace=${encodeURIComponent(value)}`;
		}
		async function read(response) {
			const text = await response.text();
			let value = {};
			try {
				value = text.trim() === "" ? {} : JSON.parse(text);
			} catch {
				throw new Error(`Prisma integration returned a non-JSON response (${String(response.status)}).`);
			}
			if (!response.ok) {
				const failure = value;
				throw new Error(typeof failure.error === "string" ? failure.error : `Request failed (${String(response.status)}).`);
			}
			return value;
		}
		async function readPrismaRuntime(workspace, signal) {
			return await read(await fetch(withWorkspace(`${BASE}/state`, workspace), {
				cache: "no-store",
				...signal === void 0 ? {} : { signal }
			}));
		}
		async function startPrismaRuntime(workspace) {
			return (await read(await fetch(withWorkspace(`${BASE}/start`, workspace), {
				method: "POST",
				body: "{}",
				headers: { "content-type": "application/json" }
			}))).state;
		}
		async function readPrismaSsh(workspace, signal) {
			return await read(await fetch(withWorkspace(`${BASE}/ssh`, workspace), {
				cache: "no-store",
				...signal === void 0 ? {} : { signal }
			}));
		}
		async function connectPrismaSsh(workspace, request) {
			return (await read(await fetch(withWorkspace(`${BASE}/ssh`, workspace), {
				method: "POST",
				body: JSON.stringify(request),
				headers: { "content-type": "application/json" }
			}))).state;
		}
		async function disconnectPrismaSsh(workspace) {
			return (await read(await fetch(withWorkspace(`${BASE}/ssh/disconnect`, workspace), {
				method: "POST",
				body: "{}",
				headers: { "content-type": "application/json" }
			}))).state;
		}
		async function forgetPrismaSsh(workspace) {
			return (await read(await fetch(withWorkspace(`${BASE}/ssh/forget`, workspace), {
				method: "POST",
				body: "{}",
				headers: { "content-type": "application/json" }
			}))).state;
		}
		//#endregion
		//#region src/client/store.ts
		/** Observable launch state shared by the sidebar entry and its session observer. */
		function createLauncherStore() {
			return (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({
				status: "stopped",
				active: false
			});
		}
		function patchLauncher(store, patch) {
			store.set({
				...store.getSnapshot(),
				...patch
			});
		}
		//#endregion
		//#region src/client/controller.ts
		const PRESET = "prisma";
		const BROWSER_KIND = "browser";
		const WORKSPACE_REQUIRED = "workspaceRequired";
		function delay(ms) {
			return new Promise((resolve) => setTimeout(resolve, ms));
		}
		function createPrismaLauncherController(ctx, launcher) {
			let opening = false;
			let autoSession;
			let autoWorkspace;
			let disposed = false;
			const presetOf = (id) => ctx.sessions.list.getSnapshot().byId[id]?.projectionValues?.agentPreset ?? void 0;
			const isPrisma = (id) => id !== void 0 && presetOf(id) === PRESET;
			/**
			* A Session's current workspace. The projected `workingDirectory` follows
			* Host workspace changes; the header cwd is the original project.
			*/
			const workspaceOf = (id) => {
				if (id === void 0) return void 0;
				const snapshot = ctx.sessions.list.getSnapshot();
				const row = snapshot.byId[id];
				const projected = (snapshot.projectionsBySession?.[id])?.values?.workingDirectory ?? (row?.projectionValues)?.workingDirectory;
				return typeof projected === "string" && projected !== "" ? projected : row?.cwd;
			};
			const browserUrl = (url) => {
				const target = new URL(url);
				target.searchParams.set("embed", "dsh");
				return target.toString();
			};
			const browserTabs = (sessionId) => ctx.sidebarRight.openTabs.getSnapshot().filter((tab) => tab.sessionId === sessionId && tab.kind === BROWSER_KIND);
			/** Replace a previous run's browser tabs (their Prisma port is no longer live). */
			function closePreviousTabs(sessionId, before) {
				const closeIn = ctx.sidebarRight.closeIn;
				if (closeIn === void 0) return;
				for (const tab of browserTabs(sessionId)) if (before.has(tab.tabId)) try {
					closeIn.call(ctx.sidebarRight, sessionId, tab.tabId);
				} catch {}
			}
			async function openSurface(url, sessionId) {
				const target = browserUrl(url);
				for (let attempt = 0; attempt < 10; attempt += 1) {
					if (disposed) return;
					const before = new Set(browserTabs(sessionId).map((tab) => tab.tabId));
					try {
						ctx.sidebarRight.openTab(BROWSER_KIND, { params: { url: target } });
						closePreviousTabs(sessionId, before);
						patchLauncher(launcher, { error: void 0 });
						return;
					} catch {
						await delay(120);
					}
				}
				patchLauncher(launcher, { error: "browserUnavailable" });
			}
			async function ensureReady(workspace) {
				const state = await startPrismaRuntime(workspace);
				patchLauncher(launcher, {
					status: state.status,
					workspace,
					...state.url === void 0 ? {} : { url: state.url },
					...state.remote === true ? { remote: true } : { remote: false },
					...state.projectId === void 0 ? { projectId: void 0 } : { projectId: state.projectId },
					...state.error === void 0 ? {} : { error: state.error.message }
				});
				if (state.status !== "ready" || state.url === void 0) throw new Error(state.error?.message ?? "Prisma did not become ready.");
				return state.url;
			}
			function pickSession() {
				const snapshot = ctx.sessions.list.getSnapshot();
				const mounted = ctx.sidebarRight.mounted.getSnapshot();
				if (isPrisma(mounted)) return mounted;
				const workspace = workspaceOf(mounted);
				if (workspace === void 0) return void 0;
				const candidates = snapshot.ids.filter((id) => presetOf(id) === PRESET && workspaceOf(id) === workspace);
				if (candidates.length === 0) return void 0;
				return candidates.sort((left, right) => (snapshot.byId[right]?.updatedAt ?? 0) - (snapshot.byId[left]?.updatedAt ?? 0))[0];
			}
			async function focusSession() {
				const existing = pickSession();
				if (existing !== void 0) {
					ctx.uiWorkspace.openSession(existing);
					return existing;
				}
				const cwd = workspaceOf(ctx.sidebarRight.mounted.getSnapshot());
				if (cwd === void 0) throw new Error(WORKSPACE_REQUIRED);
				const created = await ctx.sessions.create({
					agentPreset: PRESET,
					cwd
				});
				ctx.uiWorkspace.openSession(created);
				return created;
			}
			async function openWorkspace() {
				if (opening || disposed) return;
				opening = true;
				patchLauncher(launcher, {
					status: "starting",
					error: void 0
				});
				try {
					const session = await focusSession();
					const workspace = workspaceOf(session);
					if (workspace === void 0) throw new Error(WORKSPACE_REQUIRED);
					const url = await ensureReady(workspace);
					autoSession = session;
					autoWorkspace = workspace;
					await delay(60);
					await openSurface(url, session);
					patchLauncher(launcher, {
						status: "ready",
						active: true,
						url,
						workspace
					});
				} catch (cause) {
					patchLauncher(launcher, {
						status: "failed",
						remote: false,
						projectId: void 0,
						error: cause instanceof Error ? cause.message : String(cause)
					});
				} finally {
					opening = false;
				}
			}
			function toggleRight() {
				if (ctx.sidebarRight.isExpanded()) {
					ctx.sidebarRight.toggleExpanded();
					return;
				}
				const state = launcher.getSnapshot();
				const mounted = ctx.sidebarRight.mounted.getSnapshot();
				const workspace = workspaceOf(mounted);
				if (state.status === "ready" && state.url !== void 0 && state.workspace !== void 0 && state.workspace === workspace && mounted !== void 0) {
					openSurface(state.url, mounted);
					return;
				}
				openWorkspace();
			}
			function openSsh() {
				const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot());
				patchLauncher(launcher, {
					sshOpen: true,
					sshBusy: false,
					sshError: void 0,
					...workspace === void 0 ? {} : { workspace }
				});
				readPrismaSsh(workspace).then((settings) => {
					if (disposed) return;
					patchLauncher(launcher, { sshSettings: settings });
				}).catch((cause) => {
					if (disposed) return;
					patchLauncher(launcher, { sshError: cause instanceof Error ? cause.message : String(cause) });
				});
			}
			function closeSsh() {
				patchLauncher(launcher, {
					sshOpen: false,
					sshBusy: false,
					sshError: void 0
				});
			}
			async function connectSsh(request) {
				const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot());
				if (workspace === void 0) {
					patchLauncher(launcher, { sshError: WORKSPACE_REQUIRED });
					return;
				}
				patchLauncher(launcher, {
					sshBusy: true,
					sshError: void 0
				});
				try {
					const state = await connectPrismaSsh(workspace, request);
					patchLauncher(launcher, {
						status: state.status,
						workspace,
						...state.url === void 0 ? {} : { url: state.url },
						...state.remote === true ? { remote: true } : { remote: false },
						...state.projectId === void 0 ? {} : { projectId: state.projectId },
						...state.error === void 0 ? {} : { error: state.error.message }
					});
					if (state.status !== "ready") throw new Error(state.error?.message ?? "SSH tunnel did not become ready.");
					await openWorkspace();
					const opened = launcher.getSnapshot();
					if (opened.status !== "ready") throw new Error(opened.error ?? "Prisma did not become ready.");
					patchLauncher(launcher, {
						sshOpen: false,
						sshBusy: false,
						sshError: void 0
					});
				} catch (cause) {
					patchLauncher(launcher, {
						sshBusy: false,
						sshError: cause instanceof Error ? cause.message : String(cause)
					});
				}
			}
			async function disconnectSsh() {
				const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot());
				patchLauncher(launcher, {
					sshBusy: true,
					sshError: void 0
				});
				try {
					const state = await disconnectPrismaSsh(workspace);
					const settings = await readPrismaSsh(workspace).catch(() => ({
						configured: false,
						source: "none",
						authMethod: "password",
						hasPassword: false,
						hasPrivateKey: false,
						hasPassphrase: false,
						hasPrismaPassword: false
					}));
					patchLauncher(launcher, {
						status: state.status,
						url: void 0,
						remote: false,
						projectId: void 0,
						sshBusy: false,
						sshSettings: settings
					});
				} catch (cause) {
					patchLauncher(launcher, {
						sshBusy: false,
						sshError: cause instanceof Error ? cause.message : String(cause)
					});
				}
			}
			async function forgetSsh() {
				const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot());
				patchLauncher(launcher, {
					sshBusy: true,
					sshError: void 0
				});
				try {
					patchLauncher(launcher, {
						status: (await forgetPrismaSsh(workspace)).status,
						url: void 0,
						remote: false,
						projectId: void 0,
						sshBusy: false,
						sshSettings: {
							configured: false,
							source: "none",
							authMethod: "password",
							hasPassword: false,
							hasPrivateKey: false,
							hasPassphrase: false,
							hasPrismaPassword: false
						}
					});
				} catch (cause) {
					patchLauncher(launcher, {
						sshBusy: false,
						sshError: cause instanceof Error ? cause.message : String(cause)
					});
				}
			}
			function syncSession() {
				if (disposed || opening) return;
				const mounted = ctx.sidebarRight.mounted.getSnapshot();
				const active = isPrisma(mounted);
				if (launcher.getSnapshot().active !== active) patchLauncher(launcher, { active });
				if (!active) {
					autoSession = void 0;
					autoWorkspace = void 0;
					return;
				}
				const workspace = workspaceOf(mounted);
				if (mounted === autoSession && workspace === autoWorkspace) return;
				autoSession = mounted;
				autoWorkspace = workspace;
				(async () => {
					try {
						if (workspace === void 0) throw new Error(WORKSPACE_REQUIRED);
						const url = await ensureReady(workspace);
						await delay(80);
						await openSurface(url, mounted);
					} catch (cause) {
						patchLauncher(launcher, {
							status: "failed",
							remote: false,
							projectId: void 0,
							error: cause instanceof Error ? cause.message : String(cause)
						});
					}
				})();
			}
			const unsubscribeSessions = ctx.sessions.list.subscribe(syncSession);
			const unsubscribeMounted = ctx.sidebarRight.mounted.subscribe(syncSession);
			const syncRuntimeState = () => {
				if (disposed || opening || document.visibilityState === "hidden") return;
				const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot());
				if (workspace === void 0) return;
				readPrismaRuntime(workspace).then((state) => {
					if (disposed || opening) return;
					patchLauncher(launcher, {
						status: state.status,
						url: state.url,
						workspace,
						remote: state.remote === true,
						projectId: state.projectId,
						error: state.error?.message
					});
				}).catch(() => {});
			};
			const timer = setInterval(syncRuntimeState, 3e4);
			syncSession();
			syncRuntimeState();
			return {
				launcher,
				openWorkspace: () => {
					openWorkspace();
				},
				toggleRight,
				openSsh,
				closeSsh,
				connectSsh,
				disconnectSsh,
				forgetSsh,
				dispose: () => {
					disposed = true;
					clearInterval(timer);
					unsubscribeSessions();
					unsubscribeMounted();
				}
			};
		}
		//#endregion
		//#region src/client/ssh-dialog.tsx
		/** SSH connection dialog opened from the Prisma sidebar row. */
		function initialForm(settings) {
			return {
				host: settings?.host ?? "",
				port: String(settings?.port ?? 22),
				username: settings?.username ?? "",
				authMethod: settings?.authMethod ?? "password",
				password: "",
				privateKeyPath: settings?.privateKeyPath ?? "",
				passphrase: "",
				remotePort: String(settings?.remotePort ?? 18080),
				localPort: String(settings?.localPort ?? 0),
				hostKeyFingerprint: settings?.hostKeyFingerprint ?? "",
				autoReconnect: settings?.autoReconnect !== false,
				prismaUsername: settings?.prismaUsername ?? "",
				prismaPassword: "",
				projectId: settings?.projectId ?? "",
				projectName: settings?.projectName ?? "",
				remember: true
			};
		}
		function CloseIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "16",
				height: "16",
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "m4 4 8 8M12 4l-8 8",
					stroke: "currentColor",
					strokeWidth: "1.5",
					strokeLinecap: "round"
				})
			});
		}
		function KeyIcon$1() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: "18",
				height: "18",
				viewBox: "0 0 20 20",
				fill: "none",
				"aria-hidden": "true",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					cx: "6.5",
					cy: "10",
					r: "3.25",
					stroke: "currentColor",
					strokeWidth: "1.4"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M9.75 10h7.1M13.4 10v2.4M15.4 10v1.7",
					stroke: "currentColor",
					strokeWidth: "1.4",
					strokeLinecap: "round"
				})]
			});
		}
		/**
		* Portal-backed SSH settings dialog. Secrets stay in component state until the
		* Host accepts the same-origin connection request.
		*/
		function PrismaSshDialog({ state, workspace, t, onClose, onConnect, onDisconnect, onForget }) {
			const ids = (0, react.useId)();
			const [form, setForm] = (0, react.useState)(() => initialForm(state.sshSettings));
			const [privateKey, setPrivateKey] = (0, react.useState)("");
			const [privateKeyName, setPrivateKeyName] = (0, react.useState)("");
			const [localError, setLocalError] = (0, react.useState)();
			(0, react.useEffect)(() => {
				setForm(initialForm(state.sshSettings));
				setPrivateKey("");
				setPrivateKeyName("");
				setLocalError(void 0);
			}, [state.sshOpen, state.sshSettings]);
			(0, react.useEffect)(() => {
				if (state.sshOpen !== true) return;
				const onKeyDown = (event) => {
					if (event.key === "Escape" && state.sshBusy !== true) onClose();
				};
				window.addEventListener("keydown", onKeyDown);
				return () => {
					window.removeEventListener("keydown", onKeyDown);
				};
			}, [
				state.sshOpen,
				state.sshBusy,
				onClose
			]);
			if (state.sshOpen !== true || typeof document === "undefined") return null;
			const update = (key, value) => {
				setForm((current) => ({
					...current,
					[key]: value
				}));
			};
			const number = (value) => Number.parseInt(value, 10);
			const detail = state.sshError === "workspaceRequired" ? t("workspaceRequired") : state.sshError ?? localError;
			const hasStoredPrivateKey = state.sshSettings?.hasPrivateKey === true || form.privateKeyPath !== "";
			function choosePrivateKey(event) {
				const file = event.target.files?.[0];
				if (file === void 0) return;
				file.text().then((value) => {
					setPrivateKey(value);
					setPrivateKeyName(file.name);
					setLocalError(void 0);
				}).catch((cause) => {
					setLocalError(cause instanceof Error ? cause.message : String(cause));
				});
			}
			function submit(event) {
				event.preventDefault();
				if (form.host.trim() === "") {
					setLocalError(t("sshHostRequired"));
					return;
				}
				if (form.username.trim() === "") {
					setLocalError(t("sshUserRequired"));
					return;
				}
				const saved = state.sshSettings;
				const targetChanged = saved?.configured === true && (form.host.trim() !== (saved.host ?? "") || number(form.port) !== (saved.port ?? 22) || form.username.trim() !== (saved.username ?? ""));
				if (form.authMethod === "password" && form.password === "" && (saved?.hasPassword !== true || targetChanged)) {
					setLocalError(t("sshPasswordRequired"));
					return;
				}
				if (form.authMethod === "privateKey" && privateKey === "" && (!hasStoredPrivateKey || targetChanged)) {
					setLocalError(t("sshKeyRequired"));
					return;
				}
				if (saved?.prismaUsername !== void 0 && form.prismaUsername.trim() !== saved.prismaUsername && saved?.hasPrismaPassword === true && form.prismaPassword === "") {
					setLocalError(t("sshPrismaPasswordRequired"));
					return;
				}
				const remotePort = number(form.remotePort);
				const localPort = number(form.localPort);
				if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) {
					setLocalError(t("sshPortRequired"));
					return;
				}
				if (!Number.isInteger(localPort) || localPort < 0 || localPort > 65535) {
					setLocalError(t("sshPortRequired"));
					return;
				}
				setLocalError(void 0);
				onConnect({
					host: form.host.trim(),
					port: number(form.port),
					username: form.username.trim(),
					authMethod: form.authMethod,
					remotePort,
					localPort,
					autoReconnect: form.autoReconnect,
					...form.password === "" ? {} : { password: form.password },
					...privateKey === "" ? {} : { privateKey },
					...form.privateKeyPath.trim() === "" ? {} : { privateKeyPath: form.privateKeyPath.trim() },
					...form.passphrase === "" ? {} : { passphrase: form.passphrase },
					...form.hostKeyFingerprint.trim() === "" ? {} : { hostKeyFingerprint: form.hostKeyFingerprint.trim() },
					...form.prismaUsername.trim() === "" ? {} : { prismaUsername: form.prismaUsername.trim() },
					...form.prismaPassword === "" ? {} : { prismaPassword: form.prismaPassword },
					...form.projectId.trim() === "" ? {} : { projectId: form.projectId.trim() },
					...form.projectName.trim() === "" ? {} : { projectName: form.projectName.trim() },
					remember: form.remember
				});
			}
			const titleId = `${ids}-title`;
			const hintId = `${ids}-hint`;
			return (0, react_dom.createPortal)(/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dshPrismaSshLayer",
				role: "presentation",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
					type: "button",
					className: "dshPrismaSshBackdrop",
					"aria-label": t("sshClose"),
					onClick: () => {
						if (state.sshBusy !== true) onClose();
					}
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
					className: "dshPrismaSshDialog",
					role: "dialog",
					"aria-modal": "true",
					"aria-labelledby": titleId,
					"aria-describedby": hintId,
					onSubmit: submit,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
							className: "dshPrismaSshHeader",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dshPrismaSshHeaderIcon",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KeyIcon$1, {})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									id: titleId,
									children: t("sshTitle")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									id: hintId,
									children: t("sshHint")
								})] }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dshPrismaSshClose",
									"aria-label": t("sshClose"),
									disabled: state.sshBusy === true,
									onClick: onClose,
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(CloseIcon, {})
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dshPrismaSshCurrent",
							"data-connected": state.remote === true ? "true" : "false",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: "dshPrismaSshCurrentDot" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: state.remote === true ? t("sshConnected") : state.sshSettings?.remembered === true ? t("sshRemembered") : state.sshSettings?.configured === true ? t("sshConfigured") : t("sshNotConfigured") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("small", { children: [workspace ?? t("workspaceRequired"), state.sshSettings?.remembered === true ? ` · ${t("sshRememberedHint")}` : ""] })] })]
						}),
						detail !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dshPrismaSshNotice",
							role: "alert",
							children: detail
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dshPrismaSshScroll",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: "dshPrismaSshSection",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("sshServerSection") }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dshPrismaSshGrid",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField dshPrismaSshWide",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshHost") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													autoFocus: true,
													value: form.host,
													placeholder: "192.168.10.20",
													spellCheck: false,
													onChange: (event) => {
														update("host", event.target.value);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField dshPrismaSshPort",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshPort") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													type: "number",
													min: "1",
													max: "65535",
													value: form.port,
													onChange: (event) => {
														update("port", event.target.value);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshUser") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													value: form.username,
													placeholder: "root",
													spellCheck: false,
													onChange: (event) => {
														update("username", event.target.value);
													}
												})]
											})
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dshPrismaSshAuth",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshAuth") }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												"data-selected": form.authMethod === "password" ? "true" : "false",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													type: "radio",
													name: `${ids}-auth`,
													checked: form.authMethod === "password",
													onChange: () => {
														update("authMethod", "password");
													}
												}), t("sshPasswordAuth")]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												"data-selected": form.authMethod === "privateKey" ? "true" : "false",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													type: "radio",
													name: `${ids}-auth`,
													checked: form.authMethod === "privateKey",
													onChange: () => {
														update("authMethod", "privateKey");
													}
												}), t("sshPrivateKeyAuth")]
											})
										]
									}),
									form.authMethod === "password" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: "dshPrismaSshField",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshPassword") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											type: "password",
											autoComplete: "new-password",
											value: form.password,
											placeholder: state.sshSettings?.hasPassword === true ? t("sshPasswordSaved") : "",
											onChange: (event) => {
												update("password", event.target.value);
											}
										})]
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dshPrismaSshKeyBlock",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dshPrismaSshKeyRow",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
													className: "dshPrismaSshFileButton",
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)(KeyIcon$1, {}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshChooseKey") }),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
															type: "file",
															accept: ".pem,.key,id_rsa,id_ed25519",
															onChange: choosePrivateKey
														})
													]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dshPrismaSshKeyName",
													children: privateKeyName !== "" ? privateKeyName : hasStoredPrivateKey ? t("sshKeySaved") : t("sshNoKey")
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshPrivateKeyPath") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													value: form.privateKeyPath,
													placeholder: "C:\\Users\\Administrator\\.ssh\\id_ed25519",
													spellCheck: false,
													onChange: (event) => {
														update("privateKeyPath", event.target.value);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshPassphrase") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													type: "password",
													autoComplete: "new-password",
													value: form.passphrase,
													placeholder: state.sshSettings?.hasPassphrase === true ? t("sshPasswordSaved") : "",
													onChange: (event) => {
														update("passphrase", event.target.value);
													}
												})]
											})
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dshPrismaSshGrid",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											className: "dshPrismaSshField",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshRemotePort") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "number",
												min: "1",
												max: "65535",
												value: form.remotePort,
												onChange: (event) => {
													update("remotePort", event.target.value);
												}
											})]
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											className: "dshPrismaSshField",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshLocalPort") }),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													type: "number",
													min: "0",
													max: "65535",
													value: form.localPort,
													onChange: (event) => {
														update("localPort", event.target.value);
													}
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", { children: t("sshLocalPortHint") })
											]
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: "dshPrismaSshField",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshFingerprint") }),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												value: form.hostKeyFingerprint,
												placeholder: "SHA256:...",
												spellCheck: false,
												onChange: (event) => {
													update("hostKeyFingerprint", event.target.value);
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("small", { children: t("sshFingerprintHint") })
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: "dshPrismaSshCheck",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											type: "checkbox",
											checked: form.autoReconnect,
											onChange: (event) => {
												update("autoReconnect", event.target.checked);
											}
										}), t("sshAutoReconnect")]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: "dshPrismaSshCheck",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											type: "checkbox",
											checked: form.remember,
											onChange: (event) => {
												update("remember", event.target.checked);
											}
										}), t("sshRemember")]
									})
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: "dshPrismaSshSection",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("sshPrismaSection") }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dshPrismaSshSectionHint",
										children: t("sshPrismaHint")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dshPrismaSshGrid",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshPrismaUser") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													value: form.prismaUsername,
													spellCheck: false,
													onChange: (event) => {
														update("prismaUsername", event.target.value);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshPrismaPassword") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													type: "password",
													autoComplete: "new-password",
													value: form.prismaPassword,
													placeholder: state.sshSettings?.hasPrismaPassword === true ? t("sshPasswordSaved") : "",
													onChange: (event) => {
														update("prismaPassword", event.target.value);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshProjectId") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													value: form.projectId,
													onChange: (event) => {
														update("projectId", event.target.value);
													}
												})]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
												className: "dshPrismaSshField",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("sshProjectName") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													value: form.projectName,
													onChange: (event) => {
														update("projectName", event.target.value);
													}
												})]
											})
										]
									})
								]
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
							className: "dshPrismaSshFooter",
							children: [
								state.remote === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dshPrismaSshDanger",
									disabled: state.sshBusy === true,
									onClick: () => {
										onDisconnect();
									},
									children: t("sshDisconnect")
								}),
								state.remote !== true && state.sshSettings?.remembered === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dshPrismaSshQuiet",
									disabled: state.sshBusy === true,
									onClick: () => {
										onForget();
									},
									children: t("sshForget")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: "dshPrismaSshSpacer" }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dshPrismaSshCancel",
									disabled: state.sshBusy === true,
									onClick: onClose,
									children: t("sshCancel")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "submit",
									className: "dshPrismaSshConnect",
									disabled: state.sshBusy === true,
									children: state.sshBusy === true ? t("sshConnecting") : t("sshConnect")
								})
							]
						})
					]
				})]
			}), document.body);
		}
		//#endregion
		//#region src/client/launcher.tsx
		/** Sidebar entry: start Prisma, focus its DSH Session and mirror the surface on the right. */
		function PrismaIcon({ size = 16 }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				"data-icon": "prisma",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M2.6 3.4h10.8v9.2H2.6z",
						stroke: "currentColor",
						strokeWidth: "1.2",
						strokeLinejoin: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M2.6 6.2h10.8M5.4 6.2v6.4",
						stroke: "currentColor",
						strokeWidth: "1.2",
						strokeLinejoin: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8.4",
						cy: "9.1",
						r: "1.1",
						fill: "currentColor"
					})
				]
			});
		}
		function ChevronIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "14",
				height: "14",
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M6 3.5 10.5 8 6 12.5",
					stroke: "currentColor",
					strokeWidth: "1.4",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			});
		}
		function KeyIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: "15",
				height: "15",
				viewBox: "0 0 20 20",
				fill: "none",
				"aria-hidden": "true",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					cx: "6.5",
					cy: "10",
					r: "3.1",
					stroke: "currentColor",
					strokeWidth: "1.4"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M9.6 10h7.2M13.3 10v2.2M15.2 10v1.5",
					stroke: "currentColor",
					strokeWidth: "1.4",
					strokeLinecap: "round"
				})]
			});
		}
		/** One sidebar row: body opens the DSH Prisma Session, the chevron only toggles the right column. */
		function PrismaLauncher({ wide, t, launcher, openWorkspace, toggleRight, openSsh, closeSsh, connectSsh, disconnectSsh, forgetSsh }) {
			const state = (0, react.useSyncExternalStore)(launcher.subscribe, launcher.getSnapshot);
			const statusLabel = t(state.status);
			const tip = (state.error === "browserUnavailable" ? t("browserUnavailable") : state.error === "workspaceRequired" ? t("workspaceRequired") : state.error) ?? `${t("title")} · ${statusLabel}`;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dshPrismaNavRow",
					"data-wide": wide,
					"data-active": state.active ? "true" : "false",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
						label: tip,
						delayMs: 500,
						disabled: wide,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							className: "dshPrismaOpen",
							"aria-label": t("open"),
							"aria-current": state.active ? "page" : void 0,
							onClick: () => {
								openWorkspace();
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dshPrismaGlyph",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PrismaIcon, { size: wide ? 16 : 18 })
								}),
								wide && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dshPrismaLabel",
									children: t("title")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dshPrismaDot",
									"data-status": state.status,
									"aria-label": statusLabel
								})
							]
						})
					}), wide && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
						label: t("rightPanel"),
						delayMs: 500,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dshPrismaToggle",
							"aria-label": t("rightPanel"),
							onClick: () => {
								toggleRight();
							},
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChevronIcon, {})
						})
					})]
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
					label: `${t("ssh")} · ${t("sshHint")}`,
					delayMs: 500,
					disabled: wide,
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dshPrismaSshRow",
						"data-wide": wide,
						"aria-label": t("ssh"),
						onClick: () => {
							openSsh();
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dshPrismaSshGlyph",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(KeyIcon, {})
						}), wide && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dshPrismaSshLabel",
							children: t("ssh")
						})]
					})
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PrismaSshDialog, {
					state,
					workspace: state.workspace,
					t,
					onClose: closeSsh,
					onConnect: connectSsh,
					onDisconnect: disconnectSsh,
					onForget: forgetSsh
				})
			] });
		}
		//#endregion
		//#region src/client/locales.ts
		/** Sidebar copy for the Prisma entry. */
		const zh = {
			title: "Prisma 测试",
			open: "打开 Prisma 测试工作区",
			rightPanel: "展开或收起 Prisma 界面",
			stopped: "未启动",
			starting: "启动中…",
			ready: "已就绪",
			stopping: "正在停止…",
			failed: "启动失败",
			browserUnavailable: "右侧浏览器面板未启用，无法显示 Prisma。",
			workspaceRequired: "请先为当前会话选择工作区，Prisma 会在工作区的 .prisma 目录中运行。",
			ssh: "SSH 连接",
			sshTitle: "SSH 连接",
			sshHint: "登录服务器并自动建立端口转发，不需要在手动机上另开 ssh -L。",
			sshClose: "关闭 SSH 连接窗口",
			sshConnected: "SSH 隧道已连接",
			sshConfigured: "已保存 SSH 配置",
			sshRemembered: "已保存，下次可直接连接",
			sshRememberedHint: "连接信息取自本机凭据库",
			sshNotConfigured: "尚未配置 SSH 连接",
			sshServerSection: "SSH 服务器",
			sshHost: "服务器地址",
			sshPort: "SSH 端口",
			sshUser: "SSH 账号",
			sshAuth: "认证方式",
			sshPasswordAuth: "密码",
			sshPrivateKeyAuth: "私钥",
			sshPassword: "SSH 密码",
			sshPasswordSaved: "已保存，留空沿用",
			sshChooseKey: "选择私钥文件",
			sshPrivateKeyPath: "私钥路径（可选）",
			sshPassphrase: "私钥口令",
			sshKeySaved: "已保存私钥",
			sshNoKey: "未选择文件",
			sshRemotePort: "服务器 Prisma 端口",
			sshLocalPort: "本地端口",
			sshLocalPortHint: "0 表示自动分配",
			sshFingerprint: "主机指纹（可选）",
			sshFingerprintHint: "首次连接会自动记录；如管理员提供 SHA256 指纹，可直接填入。",
			sshAutoReconnect: "断线后自动重连",
			sshRemember: "记住连接信息（下次自动带出）",
			sshForget: "清除已保存",
			sshPrismaSection: "Prisma 登录",
			sshPrismaHint: "SSH 账号用于登录 Linux；Prisma 账号用于打开项目和调用接口，两者可以不同。",
			sshPrismaUser: "Prisma 账号",
			sshPrismaPassword: "Prisma 密码",
			sshProjectId: "项目 ID（可选）",
			sshProjectName: "项目名称（可选）",
			sshConnect: "连接并打开",
			sshDisconnect: "断开 SSH 连接",
			sshCancel: "取消",
			sshConnecting: "正在连接…",
			sshHostRequired: "请输入服务器地址。",
			sshUserRequired: "请输入 SSH 账号。",
			sshPasswordRequired: "请输入 SSH 密码。",
			sshKeyRequired: "请选择 SSH 私钥文件。",
			sshPrismaPasswordRequired: "Prisma 账号已更改，请重新输入 Prisma 密码。",
			sshPortRequired: "端口必须是有效数字。"
		};
		const en = {
			title: "Prisma Test",
			open: "Open the Prisma test workspace",
			rightPanel: "Expand or collapse the Prisma surface",
			stopped: "Stopped",
			starting: "Starting…",
			ready: "Ready",
			stopping: "Stopping…",
			failed: "Failed to start",
			browserUnavailable: "The right-side Browser panel is not enabled, so Prisma cannot be shown.",
			workspaceRequired: "Choose a workspace for the current session first. Prisma runs in that workspace’s .prisma directory.",
			ssh: "SSH connection",
			sshTitle: "SSH connection",
			sshHint: "Sign in to the server and forward the Prisma port automatically, without a manual ssh -L window.",
			sshClose: "Close SSH connection dialog",
			sshConnected: "SSH tunnel connected",
			sshConfigured: "Saved SSH configuration",
			sshRemembered: "Saved; ready to reconnect",
			sshRememberedHint: "connection details loaded from the local credential store",
			sshNotConfigured: "No SSH connection configured",
			sshServerSection: "SSH server",
			sshHost: "Server address",
			sshPort: "SSH port",
			sshUser: "SSH account",
			sshAuth: "Authentication",
			sshPasswordAuth: "Password",
			sshPrivateKeyAuth: "Private key",
			sshPassword: "SSH password",
			sshPasswordSaved: "Saved; leave blank to reuse",
			sshChooseKey: "Choose private-key file",
			sshPrivateKeyPath: "Private-key path (optional)",
			sshPassphrase: "Private-key passphrase",
			sshKeySaved: "Saved private key",
			sshNoKey: "No file selected",
			sshRemotePort: "Prisma port on server",
			sshLocalPort: "Local port",
			sshLocalPortHint: "0 chooses a free port",
			sshFingerprint: "Host fingerprint (optional)",
			sshFingerprintHint: "The first connection is remembered; paste the administrator’s SHA256 value when provided.",
			sshAutoReconnect: "Reconnect after a dropped connection",
			sshRemember: "Remember these settings for next time",
			sshForget: "Clear saved settings",
			sshPrismaSection: "Prisma sign-in",
			sshPrismaHint: "The SSH account signs in to Linux; the Prisma account opens projects and calls the API. They can differ.",
			sshPrismaUser: "Prisma account",
			sshPrismaPassword: "Prisma password",
			sshProjectId: "Project ID (optional)",
			sshProjectName: "Project name (optional)",
			sshConnect: "Connect and open",
			sshDisconnect: "Disconnect SSH",
			sshCancel: "Cancel",
			sshConnecting: "Connecting…",
			sshHostRequired: "Enter the server address.",
			sshUserRequired: "Enter the SSH account.",
			sshPasswordRequired: "Enter the SSH password.",
			sshKeyRequired: "Choose an SSH private-key file.",
			sshPrismaPasswordRequired: "The Prisma account changed; enter its password again.",
			sshPortRequired: "Ports must be valid numbers."
		};
		//#endregion
		//#region src/client/styles.ts
		/** Product styles for the sidebar entry, matching the official panel rows. */
		const STYLE_ID = "dsh-prisma-launcher-style";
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
`;
		/** Install the entry's styles once and return their disposer. */
		function installPrismaStyles() {
			if (document.getElementById(STYLE_ID) !== null) return () => {};
			const style = document.createElement("style");
			style.id = STYLE_ID;
			style.textContent = CSS;
			document.head.appendChild(style);
			return () => {
				if (style.isConnected) style.remove();
			};
		}
		//#endregion
		//#region src/client/index.ts
		const NS = "prisma";
		const inject = [
			"slots",
			"locale",
			"sessions",
			"uiWorkspace",
			"sidebarRight"
		];
		/**
		* Register the Prisma entry. The versioned sidebar patch declares
		* `sidebar.navigation.action`; an unpatched release falls back to the footer
		* slot so the product still has an entry.
		* @param ctx - Client root context.
		*/
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "prisma: dictionaries");
			ctx.effect(() => installPrismaStyles(), "prisma: styles");
			const controller = createPrismaLauncherController(ctx, createLauncherStore());
			ctx.effect(() => () => {
				controller.dispose();
			}, "prisma: session observer");
			const registerNavigation = () => ctx.slots.inject("sidebar.navigation.action", () => ctx.slots.register({
				name: "sidebar.navigation.action",
				id: "prisma",
				order: 5,
				label: () => ctx.locale.bind(NS)("title"),
				locale: NS,
				inject: () => ({ ...controller })
			}, PrismaLauncher));
			const registerFooter = () => ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
				name: "sidebar.footer.action",
				id: "prisma",
				order: 5,
				label: () => ctx.locale.bind(NS)("title"),
				locale: NS,
				inject: () => ({ ...controller })
			}, PrismaLauncher));
			ctx.effect(() => {
				const entry = registerNavigation();
				let fallback;
				const timer = setTimeout(() => {
					if (ctx.slots.spec?.("sidebar.navigation.action") !== void 0) return;
					fallback = registerFooter();
				}, 600);
				return () => {
					clearTimeout(timer);
					fallback?.();
					entry();
				};
			}, "prisma: sidebar entry");
		}
		//#endregion
		exports.NS = NS;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map