import logger from './logger.js';
import { CLOSE_CODES, SUPERSEDED_CODE } from './constants.js';

const PING_INTERVAL_MS = 30_000;
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 60_000;
const NORMAL_CLOSE = 1000;
const SILENT_CLOSE = 4000;
const MAX_MISSED_PINGS = 3;
const FATAL_CODES = new Set(Object.values(CLOSE_CODES));
const PASSED_ON = new Set(['op', 'ack']);

/**
 * One WebSocket to dnd: sends hello on open, answers pings, pings every 30 s and reconnects
 * with backoff until closed, refused (4401/4409/4426) or superseded (4410). A socket that answers none
 * of three pings is dropped and reopened. Never logs frames: hello holds the token.
 */
export class Connection {
    #url;
    #token;
    #world;
    #info;
    #handlers;
    #socket = null;
    #pingTimer = null;
    #retryTimer = null;
    #retryMs = FIRST_RETRY_MS;
    #missedPings = 0;
    #stopped = false;

    /**
     * @param {object} options
     * @param {string} options.url dnd's sync address.
     * @param {string} options.token The world's sync token.
     * @param {string} options.world The world id.
     * @param {() => object} options.info Builds the hello `info`.
     * @param {(frame: object) => void} options.onFrame Called with each `op` or `ack` frame.
     * @param {(since: object) => void} options.onWelcome Called with dnd's cursors after hello.
     * @param {(code: number) => void} options.onFatal Called once when dnd refuses the connection.
     * @param {() => void} options.onLost Called each time the socket closes and a retry is scheduled.
     * @param {() => void} [options.onSuperseded] Called when dnd closes this socket for a newer client.
     */
    constructor({
        url,
        token,
        world,
        info,
        onFrame,
        onWelcome,
        onFatal,
        onLost,
        onSuperseded = () => {},
    }) {
        this.#url = url;
        this.#token = token;
        this.#world = world;
        this.#info = info;
        this.#handlers = { onFrame, onWelcome, onFatal, onLost, onSuperseded };
    }

    #connect() {
        let socket;
        try {
            socket = new WebSocket(this.#url);
        } catch (error) {
            logger.error('Could not open the dnd connection', error);
            this.#handlers.onLost();
            this.#scheduleRetry();
            return;
        }
        this.#socket = socket;
        socket.addEventListener('open', () => this.#onOpen(socket));
        socket.addEventListener('message', (message) => this.#onMessage(message.data));
        socket.addEventListener('close', (event) => this.#onClose(socket, event.code));
    }

    #onOpen(socket) {
        if (socket !== this.#socket) return;
        socket.send(
            JSON.stringify({
                type: 'hello',
                token: this.#token,
                world: this.#world,
                info: this.#info(),
            }),
        );
        this.#missedPings = 0;
        this.#pingTimer = setInterval(() => this.#ping(socket), PING_INTERVAL_MS);
    }

    #ping(socket) {
        if (this.#missedPings >= MAX_MISSED_PINGS) {
            logger.warn('dnd stopped answering; reconnecting');
            this.#stopPing();
            this.#socket = null;
            socket.close(SILENT_CLOSE);
            this.#handlers.onLost();
            this.#scheduleRetry();
            return;
        }
        this.#missedPings++;
        this.send({ type: 'ping' });
    }

    #onMessage(text) {
        this.#missedPings = 0;
        let frame;
        try {
            frame = JSON.parse(text);
        } catch {
            logger.warn('Ignored a frame from dnd that is not JSON');
            return;
        }
        if (frame === null || typeof frame !== 'object' || Array.isArray(frame)) {
            logger.warn('Ignored a frame from dnd that is not an object');
            return;
        }
        if (frame.type === 'ping') {
            this.send({ type: 'pong' });
        } else if (frame.type === 'pong') {
            // Keep-alive answer; nothing to do.
        } else if (frame.type === 'welcome') {
            this.#retryMs = FIRST_RETRY_MS;
            this.#handlers.onWelcome(frame.since ?? {});
        } else if (PASSED_ON.has(frame.type)) {
            this.#handlers.onFrame(frame);
        } else {
            logger.warn(`Ignored a frame from dnd of unknown type "${String(frame.type)}"`);
            if (typeof frame.id === 'string') {
                this.send({ type: 'result', id: frame.id, ok: false, error: 'unknown frame type' });
            }
        }
    }

    #onClose(socket, code) {
        if (socket !== this.#socket) return;
        this.#stopPing();
        this.#socket = null;
        if (this.#stopped) return;
        if (code === SUPERSEDED_CODE) {
            this.#stopped = true;
            this.#handlers.onSuperseded();
            return;
        }
        if (FATAL_CODES.has(code)) {
            this.#stopped = true;
            this.#handlers.onFatal(code);
            return;
        }
        this.#handlers.onLost();
        this.#scheduleRetry();
    }

    #scheduleRetry() {
        const delay = this.#retryMs;
        this.#retryMs = Math.min(this.#retryMs * 2, MAX_RETRY_MS);
        this.#retryTimer = setTimeout(() => {
            if (!this.#stopped) this.#connect();
        }, delay);
    }

    #stopPing() {
        clearInterval(this.#pingTimer);
        this.#pingTimer = null;
    }

    open() {
        this.#stopped = false;
        this.#connect();
    }

    close() {
        this.#stopped = true;
        clearTimeout(this.#retryTimer);
        this.#stopPing();
        this.#socket?.close(NORMAL_CLOSE);
        this.#socket = null;
    }

    /**
     * @param {object} frame A protocol frame.
     * @returns {boolean} Whether it was sent.
     */
    send(frame) {
        if (this.#socket?.readyState !== WebSocket.OPEN) return false;
        this.#socket.send(JSON.stringify(frame));
        return true;
    }
}
