// SPDX-License-Identifier: GPL-3.0-only
// Raw TCP for the installer page: sockets to the TV's sdbd, a one-shot server for the certificate handoff,
// the two HTTP calls the installer needs (the TV's REST answer, Samsung's certificate request) and the
// phone's network addresses. The page may only reach what the installer needs: private-network addresses
// on the TV's ports, and Samsung's certificate service over https.
package io.github.tizenshelf.tizenshelf.installer

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.SystemClock
import android.text.TextUtils
import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLDecoder
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateFactory
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManagerFactory
import kotlin.concurrent.withLock
import org.json.JSONException
import org.json.JSONObject

private const val CONNECT_TIMEOUT_MS = 5000
private const val READ_TIMEOUT_MS = 60000
private const val CLIENT_TIMEOUT_MS = 3000
private const val MAX_LINE = 2048
private const val MAX_HEADERS = 32
private const val MAX_BODY = 256
private const val MAX_CSR = 4096

/** The store's one-time key and its author certificate, in the second exchange. */
private const val MAX_QUESTION = 8192
private const val SAMSUNG_HOST = "svdca.samsungqbe.com"

private val IPV4 = Regex("\\d{1,3}(\\.\\d{1,3}){3}")
private val TV_REST = Regex("^http://([0-9.]+):(?:(8001)/api/v2/|(2792)/ready)$")
private const val READY_PORT = 2792
private const val MAX_TV_ANSWER = 64 * 1024

/** The one app the TV's REST port may be asked to open (packages/core/src/tv-discovery.ts). */
private const val STORE_APP = "TizenShelf.App"
/** The TV's Apps, which may only be asked about (packages/core/src/tv-remote.ts, APPS_IDS). */
private val APPS_IDS = setOf("org.volt.apps", "com.samsung.tv.store")
private const val SIGN_IN_PATH = "/signin/callback"
private val PUBLIC_KEY = Regex("[0-9a-f]{130}")
private val ACK_MAC = Regex("\"mac\"\\s*:\\s*\"([0-9a-f]{64})\"")

private fun decode(text: String): ByteArray = Base64.decode(text, Base64.NO_WRAP)

private fun encode(data: ByteArray, length: Int): String = Base64.encodeToString(data, 0, length, Base64.NO_WRAP)

private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }

// The TV and the phone are on the same private network: nothing else is a place this page may talk to.
private fun privateHost(host: String?): Boolean = try {
    // 10/8, 172.16/12 and 192.168/16 only: the same rule as the store's (docs/handoff.md).
    host != null && IPV4.matches(host) && InetAddress.getByName(host).let { it is Inet4Address && it.isSiteLocalAddress }
} catch (error: Exception) {
    false
}

// A bounded line: nothing a client sends can grow without limit.
private fun boundedLine(input: InputStream): String {
    val text = StringBuilder()
    while (text.length < MAX_LINE) {
        val next = input.read()
        if (next < 0 || next == '\n'.code) return text.toString().replace("\r", "")
        text.append(next.toChar())
    }
    throw IOException("line too long")
}

// Up to `length` bytes of a request's body; fewer when the client stops early.
private fun readBody(input: InputStream, length: Int): String {
    val raw = ByteArray(length)
    var got = 0
    while (got < length) {
        val read = input.read(raw, got, length - got)
        if (read < 0) break
        got += read
    }
    return String(raw, 0, got, Charsets.UTF_8)
}

/** The first line of a request, and how long its body is. */
private class Head(val method: String, val path: String, val length: Int)

private fun readHead(input: InputStream): Head {
    val request = boundedLine(input).split(" ")
    var length = 0
    for (i in 0 until MAX_HEADERS) {
        val header = boundedLine(input)
        if (header.isEmpty()) break
        if (header.lowercase().startsWith("content-length:")) length = header.substring(15).trim().toInt()
    }
    return Head(request.getOrElse(0) { "" }, request.getOrElse(1) { "" }, length)
}

private fun respond(client: Socket, status: Int, type: String, payload: ByteArray) {
    val head = "HTTP/1.1 $status X\r\ncontent-type: $type\r\nconnection: close\r\ncontent-length: ${payload.size}\r\n\r\n"
    val out = client.getOutputStream()
    out.write(head.toByteArray(Charsets.ISO_8859_1))
    out.write(payload)
    out.flush()
}

private fun closeQuietly(socket: java.io.Closeable) {
    try {
        socket.close()
    } catch (ignored: Exception) {
    }
}

// One writer thread per socket keeps the order of the packets, and a failed write is reported.
private class Conn(val socket: Socket) {
    val writer: ExecutorService = Executors.newSingleThreadExecutor()

    @Volatile
    var closing = false

    fun shutdown() {
        closing = true
        writer.shutdownNow()
        closeQuietly(socket)
    }

    // What the page wrote still goes out first: sdbd must get the closing packet, not a reset it
    // may still hold when the next connection comes.
    fun closeAfterWrites() {
        closing = true
        try {
            writer.execute(::shutdown)
        } catch (alreadyClosed: Exception) {
            shutdown()
        }
    }
}

/**
 * Whether the engine can read this as Samsung's answer: JSON, or an address with it in its query
 * (parseAccessInfo in packages/core/src/samsung-cert.ts).
 */
internal fun isAnswer(text: String): Boolean {
    fun named(field: (String) -> String?): Boolean =
        listOf(listOf("access_token", "accessToken"), listOf("userId", "user_id")).all { names -> names.any { !field(it).isNullOrEmpty() } }

    fun inJson(json: String): Boolean? = try {
        JSONObject(json).let { data -> named { name -> data.opt(name)?.takeIf { it is String || it is Number }?.toString() } }
    } catch (notJson: JSONException) {
        null
    }
    inJson(text)?.let { return it }
    val fields = text.trim().substringAfter('?').split("&").associate {
        URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8")
    }
    val code = fields["code"]
    return if (code.isNullOrEmpty()) named(fields::get) else inJson(code) == true
}

/**
 * Samsung's sign-in comes back to http://localhost:4794/signin/callback as a form post with the answer
 * in `code` (or as an address with the answer in its query). Listens on the loopback only, until one
 * answer came; any other text is refused, and the wait goes on.
 */
internal class SignInListener(private val context: () -> Context, private val onAnswer: (String) -> Unit) {
    private val workers: ExecutorService = Executors.newCachedThreadPool()
    private val sockets = CopyOnWriteArrayList<ServerSocket>()
    private val loops = CopyOnWriteArrayList<Future<*>>()

    /** A string of the installer's table, safe inside the callback's page. */
    private fun say(id: Int): String = TextUtils.htmlEncode(context().getString(id))

    fun close() {
        sockets.forEach(::closeQuietly)
        // The port is free only once the accept() blocked on it has returned, a moment after the
        // close: wait for it, or a listen that follows at once finds the port taken.
        for (loop in loops) {
            try {
                loop.get(1, TimeUnit.SECONDS)
            } catch (ignored: Exception) {
            }
        }
        sockets.clear()
        loops.clear()
    }

    fun shutdown() {
        close()
        workers.shutdownNow()
    }

    /** False when another app holds the port. */
    fun listen(port: Int): Boolean {
        close()
        for (host in arrayOf("127.0.0.1", "::1")) {
            val socket = try {
                ServerSocket(port, 5, InetAddress.getByName(host))
            } catch (busy: Exception) {
                // A phone without ::1 is fine. A port another app holds is not: that app would get Samsung's
                // redirect. The sign-in goes on without this listener: the person pastes the answer (host.ts).
                val reason = busy.message.toString()
                if (host == "127.0.0.1" || reason.contains("EADDRINUSE") || reason.contains("in use")) {
                    close()
                    return false
                }
                continue
            }
            sockets.add(socket)
            loops.add(
                workers.submit(
                    Runnable {
                        while (!socket.isClosed) {
                            try {
                                val client = socket.accept()
                                workers.execute { answer(client, port) }
                            } catch (closed: Exception) {
                                return@Runnable
                            }
                        }
                    },
                ),
            )
        }
        return true
    }

    private fun pastePage(text: Int): String =
        "<!doctype html><meta charset=utf-8><title>${say(R.string.paste_title)}</title><p>${say(text)}</p>" +
            "<form method=post><textarea name=code rows=6 cols=40></textarea><p><button>${say(R.string.paste_send)}</button></p></form>"

    private fun answer(client: Socket, port: Int) {
        try {
            client.soTimeout = CLIENT_TIMEOUT_MS
            val input = client.getInputStream()
            val request = boundedLine(input).split(" ")
            var length = 0
            var host = ""
            for (i in 0 until MAX_HEADERS) {
                val header = boundedLine(input)
                if (header.isEmpty()) break
                val lower = header.lowercase()
                if (lower.startsWith("content-length:")) length = header.substring(15).trim().toInt()
                if (lower.startsWith("host:")) host = header.substring(5).trim()
            }
            val method = request.getOrElse(0) { "" }
            val target = request.getOrElse(1) { "" }
            val own = host == "localhost:$port" || host == "127.0.0.1:$port" || host == "[::1]:$port"
            var answer: String? = null
            var status = 404
            var page = "not found"
            if (own && target.substringBefore('?') == SIGN_IN_PATH) {
                if (method == "GET" && '?' in target) {
                    answer = "http://localhost:$port$target"
                } else if (method == "GET") {
                    status = 200
                    page = pastePage(R.string.callback_paste)
                } else if (method == "POST" && length > 0 && length <= 8192) {
                    for (field in readBody(input, length).split("&")) {
                        if (field.startsWith("code=")) answer = URLDecoder.decode(field.substring(5), "UTF-8")
                    }
                    if (answer == null) {
                        status = 400
                        page = "bad request"
                    }
                } else {
                    status = 400
                    page = "bad request"
                }
                // Any page can send the browser here: another text must not end the wait for the answer.
                if (answer != null && !isAnswer(answer)) {
                    answer = null
                    status = 400
                    page = pastePage(R.string.paste_wrong)
                }
                if (answer != null) {
                    status = 200
                    // The app comes back over the sign-in tab by itself; should Android keep it behind, a
                    // link takes the person back to it.
                    page = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>${say(R.string.callback_done_title)}</title>" +
                        "<p>${say(R.string.callback_return)} <a href=\"intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=" +
                        context().packageName + ";end\">${say(R.string.callback_return_link)}</a></p>"
                }
            }
            respond(client, status, "text/html; charset=utf-8", page.toByteArray())
            if (answer != null) {
                close()
                onAnswer(answer)
            }
        } catch (ignored: Exception) {
        } finally {
            closeQuietly(client)
        }
    }
}

/** What the TV gets at its next question in the second exchange: a certificate has the status 200. */
internal class ExchangeAnswer(val status: Int, val body: String, val ack: String)

/**
 * The server of the second handoff exchange (docs/handoff.md), as packages/installer's exchange-server.ts:
 * it knows no cryptography. It gives this phone's public key, tells the page what the TV sent, and gives the TV
 * the answer that the page set.
 */
internal class HandoffExchange(
    private val server: ServerSocket,
    private val tvIp: String,
    serveId: String,
    private val pub: String,
    private val ackWaitMs: Long,
    private val workers: ExecutorService,
    private val emit: (String, Map<String, String>) -> Unit,
) {
    private val base = "/handoff/$serveId"
    private val lock = ReentrantLock()
    private val changed = lock.newCondition()

    /** The TV's one-time key: a second one means that two sides ask. */
    private var theirs: String? = null
    private var answer: ExchangeAnswer? = null
    private var fetched = false
    private var finished = false
    private var done = false
    private var contested = false
    private var closed = false

    fun start() = workers.execute {
        while (!server.isClosed) {
            try {
                val client = server.accept()
                workers.execute { handle(client) }
            } catch (gone: Exception) {
                break
            }
        }
    }

    fun answer(next: ExchangeAnswer) = lock.withLock {
        answer = next
        changed.signalAll()
    }

    /** True when the certificate was read, or a part of it: none is read after this. */
    fun stop(): Boolean = lock.withLock {
        closed = true
        changed.signalAll()
        closeQuietly(server)
        fetched
    }

    private fun contest(): Int {
        val first = lock.withLock {
            val quiet = contested || done || closed
            contested = true
            !quiet
        }
        if (first) emit("contested", emptyMap())
        return 403
    }

    private fun handle(client: Socket) {
        val awaited = client.use {
            try {
                it.soTimeout = CLIENT_TIMEOUT_MS
                reply(it)
            } catch (broken: Exception) {
                false
            }
        }
        if (awaited) awaitAck()
    }

    /** Answers one request; true when the certificate went out with it, and its acknowledgement is awaited. */
    private fun reply(client: Socket): Boolean {
        val input = client.getInputStream()
        val head = readHead(input)
        val json = "application/json"
        val route = "${head.method} ${head.path}"
        if (route !in listOf("POST $base", "GET $base", "POST $base/shown", "POST $base/ack")) {
            respond(client, 404, json, ByteArray(0))
            return false
        }
        // Read before it is judged, so the client gets the answer, not a reset.
        val text = if (head.length in 1..MAX_QUESTION) readBody(input, head.length) else ""
        if (client.inetAddress.hostAddress != tvIp) {
            respond(client, contest(), json, ByteArray(0))
        } else if (head.method == "GET") {
            return give(client)
        } else if (head.path == base) {
            val status = ask(text)
            respond(client, status, json, if (status == 200) "{\"pub\":\"$pub\"}".toByteArray() else ByteArray(0))
        } else if (head.path == "$base/shown") {
            respond(client, 204, json, ByteArray(0))
            emit("shown", emptyMap())
        } else if (acknowledged(text)) {
            respond(client, 204, json, ByteArray(0))
            emit("acked", emptyMap())
        } else {
            respond(client, contest(), json, ByteArray(0))
        }
        return false
    }

    /** The TV's one-time key; answered once the page has an answer to follow it. */
    private fun ask(text: String): Int {
        val (given, has) = try {
            JSONObject(text).let { it.getString("pub") to it.getString("has") }
        } catch (notAQuestion: JSONException) {
            return 400
        }
        if (!PUBLIC_KEY.matches(given)) return 400
        val known = lock.withLock { theirs.also { if (it == null) theirs = given } }
        if (known == null) emit("asked", mapOf("pub" to given, "has" to has)) else if (known != given) return contest()
        return lock.withLock {
            while (answer == null && !closed) changed.await()
            if (closed) 410 else 200
        }
    }

    /** The page's answer; true when it is the certificate, which is given once. */
    private fun give(client: Socket): Boolean {
        val next = lock.withLock {
            answer.takeIf { !closed }?.also { if (it.status == 200 && !finished) fetched = true }
        }
        val json = "application/json"
        if (next?.status != 200) {
            respond(client, next?.status ?: 404, json, ByteArray(0))
            if (next?.status == 204 || next?.status == 410) emit("told", emptyMap())
            return false
        }
        if (lock.withLock { finished }) {
            contest()
            respond(client, 410, json, ByteArray(0))
            return false
        }
        respond(client, 200, json, next.body.toByteArray())
        return lock.withLock { !finished.also { finished = true } }
    }

    private fun acknowledged(text: String): Boolean = lock.withLock {
        val given = ACK_MAC.find(text)?.groupValues?.get(1) ?: return false
        // The right MAC proves that the TV opened it, also when it comes before this side saw the end.
        val wanted = answer?.ack ?: return false
        val right = MessageDigest.isEqual(given.toByteArray(), wanted.toByteArray())
        if (right) done = true
        changed.signalAll()
        right
    }

    private fun awaitAck() {
        val missing = lock.withLock {
            var left = TimeUnit.MILLISECONDS.toNanos(ackWaitMs)
            try {
                while (!done && !closed && left > 0) left = changed.awaitNanos(left)
            } catch (ended: InterruptedException) {
                return
            }
            !done && !closed
        }
        if (missing) contest()
    }
}

@CapacitorPlugin(name = "Tcp")
class TcpSocketPlugin : Plugin() {
    private val ids = AtomicInteger(1)
    private val sockets = ConcurrentHashMap<Int, Conn>()
    private val servers = ConcurrentHashMap<Int, Serve>()
    private val exchanges = ConcurrentHashMap<Int, HandoffExchange>()
    private val workers: ExecutorService = Executors.newCachedThreadPool()
    private lateinit var networks: ConnectivityManager.NetworkCallback

    private fun emit(event: String, id: Int, key: String? = null, value: String? = null) {
        val payload = JSObject()
        payload.put("id", id)
        if (key != null) payload.put(key, value)
        notifyListeners(event, payload)
    }

    // A network that comes, goes or changes its addresses is reported as "network": on the find step
    // the page searches again, so joining Wi-Fi is all the person has to do. Local-only Wi-Fi counts.
    override fun load() {
        networks = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = notifyListeners("network", JSObject())

            override fun onLost(network: Network) = notifyListeners("network", JSObject())

            override fun onLinkPropertiesChanged(network: Network, link: LinkProperties) =
                notifyListeners("network", JSObject())
        }
        context.getSystemService(ConnectivityManager::class.java).registerNetworkCallback(
            NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
            networks
        )
    }

    override fun handleOnDestroy() {
        context.getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(networks)
        sockets.values.forEach(Conn::shutdown)
        sockets.clear()
        servers.values.forEach(Serve::stop)
        servers.clear()
        exchanges.values.forEach(HandoffExchange::stop)
        exchanges.clear()
        signIn.shutdown()
        workers.shutdownNow()
    }

    // Connects to the TV's sdbd, or to its remote control (TLS on 8002, trusting the root `ca` given
    // by the page only), and starts reading; every piece that arrives is sent to the page as "data".
    @PluginMethod
    fun connect(call: PluginCall) {
        val host = call.getString("host")
        val port = call.getInt("port", 0)!!
        val ca = call.getString("ca")
        val allowed = when (port) {
            26101, 8001 -> ca == null
            8002 -> ca != null
            else -> false
        }
        if (!privateHost(host) || !allowed) {
            call.reject("Only the TV's sdb and remote control ports can be reached", "EHOSTUNREACH")
            return
        }
        workers.execute {
            val plain = Socket()
            var socket = plain
            try {
                plain.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
                plain.tcpNoDelay = true
                plain.soTimeout = READ_TIMEOUT_MS
                if (ca != null) socket = tls(plain, host!!, port, ca)
            } catch (error: Exception) {
                closeQuietly(plain)
                val code = if (error is SocketTimeoutException) "EHOSTUNREACH" else "ECONNREFUSED"
                call.reject(error.message.toString(), code)
                return@execute
            }
            val id = ids.getAndIncrement()
            val conn = Conn(socket)
            sockets[id] = conn
            call.resolve(JSObject().put("id", id))
            val buffer = ByteArray(8192)
            try {
                val input = socket.getInputStream()
                while (true) {
                    val read = try {
                        input.read(buffer)
                    } catch (idle: SocketTimeoutException) {
                        continue // quiet is not an error; the page's own timers decide
                    }
                    if (read < 0) break
                    emit("data", id, "data", encode(buffer, read))
                }
            } catch (error: Exception) {
                if (!conn.closing) emit("error", id, "message", error.message.toString())
            }
            sockets.remove(id)
            conn.closeAfterWrites()
            emit("close", id)
        }
    }

    /**
     * TLS over [plain] that trusts the root [ca] (PEM) only. A raw SSLSocket checks no host name: the
     * TV's certificate names no address.
     */
    private fun tls(plain: Socket, host: String, port: Int, ca: String): SSLSocket {
        val root = CertificateFactory.getInstance("X.509").generateCertificate(ca.byteInputStream())
        val roots = KeyStore.getInstance(KeyStore.getDefaultType())
        roots.load(null)
        roots.setCertificateEntry("root", root)
        val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        trust.init(roots)
        val context = SSLContext.getInstance("TLS")
        context.init(null, trust.trustManagers, null)
        val socket = context.socketFactory.createSocket(plain, host, port, true) as SSLSocket
        socket.startHandshake()
        return socket
    }

    @PluginMethod
    fun write(call: PluginCall) {
        val conn = sockets[call.getInt("id", 0)]
        // Bad input from the page is refused: an exception here would end the app.
        val data = try {
            decode(call.getString("data", "")!!)
        } catch (error: IllegalArgumentException) {
            call.reject("data is not base64", "EINVAL")
            return
        }
        if (conn == null) {
            call.reject("closed", "ECONNRESET")
            return
        }
        try {
            conn.writer.execute {
                try {
                    val out = conn.socket.getOutputStream()
                    out.write(data)
                    out.flush()
                    call.resolve()
                } catch (error: Exception) {
                    call.reject(error.message.toString(), "ECONNRESET")
                    conn.shutdown()
                }
            }
        } catch (rejected: Exception) {
            call.reject("closed", "ECONNRESET")
        }
    }

    // Closes this side once the queued writes are out; the TV's close comes back as "close".
    @PluginMethod
    fun end(call: PluginCall) {
        val conn = sockets[call.getInt("id", 0)]
        if (conn == null) {
            call.resolve()
            return
        }
        try {
            conn.writer.execute {
                try {
                    conn.socket.shutdownOutput()
                } catch (ignored: Exception) {
                }
                call.resolve()
            }
        } catch (closed: Exception) {
            call.resolve()
        }
    }

    @PluginMethod
    fun close(call: PluginCall) {
        sockets.remove(call.getInt("id", 0))?.closeAfterWrites()
        call.resolve()
    }

    // One-shot server for docs/handoff.md: the TV fetches the sealed certificate and acknowledges with an HMAC.
    private inner class Serve(
        val id: Int,
        val server: ServerSocket,
        val tvIp: String,
        val serveId: String,
        val key: ByteArray,
        val body: ByteArray,
        val ackWaitMs: Int
    ) {
        @Volatile
        var finished = false

        @Volatile
        var done = false

        @Volatile
        var contested = false

        @Volatile
        var notNeeded = false

        fun stop() = closeQuietly(server)

        fun contest() {
            if (contested || done) return
            contested = true
            emit("contested", id)
        }

        fun run() {
            while (!server.isClosed) {
                try {
                    val client = server.accept()
                    workers.execute { handle(client) }
                } catch (closed: Exception) {
                    return
                }
            }
        }

        fun handle(client: Socket) {
            try {
                client.soTimeout = CLIENT_TIMEOUT_MS
                val input = client.getInputStream()
                val head = readHead(input)
                val (method, path, length) = Triple(head.method, head.path, head.length)
                val base = "/handoff/$serveId"
                val fromTv = client.inetAddress.hostAddress == tvIp
                var status = 404
                var payload = ByteArray(0)
                var csr: String? = null
                if (method == "GET" && path == base) {
                    if (!fromTv) {
                        status = 403
                        contest()
                    } else if (finished) {
                        status = 410
                        contest()
                    } else {
                        status = 200
                        payload = body
                    }
                } else if (method == "POST" && path == "$base/ack") {
                    if (!fromTv || !finished || length > MAX_BODY) {
                        status = 403
                        contest()
                    } else {
                        val text = readBody(input, length)
                        val mac = Mac.getInstance("HmacSHA256")
                        mac.init(SecretKeySpec(key, "HmacSHA256"))
                        val expected = hex(mac.doFinal("ack$serveId".toByteArray()))
                        val expectedNotNeeded = hex(mac.doFinal("notneeded$serveId".toByteArray()))
                        val given = ACK_MAC.find(text)?.groupValues?.get(1)?.toByteArray() ?: ByteArray(0)
                        if (MessageDigest.isEqual(given, expected.toByteArray())) {
                            status = 204
                            done = true
                        } else if (MessageDigest.isEqual(given, expectedNotNeeded.toByteArray())) {
                            status = 204
                            done = true
                            notNeeded = true
                        } else {
                            status = 403
                            contest()
                        }
                    }
                } else if (method == "POST" && path.startsWith("$base/csr/")) {
                    // The store's certificate request for a renewal; the MAC in the path covers the body.
                    if (!fromTv || length > MAX_CSR) {
                        status = 403
                    } else {
                        val text = readBody(input, length)
                        val mac = Mac.getInstance("HmacSHA256")
                        mac.init(SecretKeySpec(key, "HmacSHA256"))
                        val expected = hex(mac.doFinal("csr$serveId$text".toByteArray()))
                        val given = path.substring(base.length + 5)
                        if (MessageDigest.isEqual(given.toByteArray(), expected.toByteArray())) {
                            status = 204
                            csr = text
                        } else {
                            status = 403
                        }
                    }
                }
                respond(client, status, "application/json", payload)
                // Finished means the TV got all of it: only then is a second fetch a second fetch.
                if (status == 200 && !finished) {
                    finished = true
                    emit("fetched", id)
                    workers.execute {
                        try {
                            Thread.sleep(ackWaitMs.toLong())
                        } catch (ignored: InterruptedException) {
                        }
                        if (!done) contest()
                    }
                }
                if (csr != null) emit("csr", id, "csr", csr)
                else if (status == 204) emit(if (notNeeded) "notneeded" else "acked", id)
            } catch (ignored: Exception) {
            } finally {
                closeQuietly(client)
            }
        }
    }

    @PluginMethod
    fun serveOnce(call: PluginCall) {
        val host = call.getString("host")
        val tvIp = call.getString("tvIp")
        val serveId = call.getString("serveId", "")!!
        val keyHex = call.getString("key", "")!!
        if (!privateHost(host) || !privateHost(tvIp) || !Regex("[0-9a-f]{32}").matches(serveId) ||
            !Regex("[0-9a-f]{64}").matches(keyHex)
        ) {
            call.reject("bad handoff request")
            return
        }
        val key = keyHex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        try {
            val socket = ServerSocket(0, 5, InetAddress.getByName(host))
            val id = ids.getAndIncrement()
            val serve = Serve(id, socket, tvIp!!, serveId, key, decode(call.getString("body", "")!!), call.getInt("ackWaitMs", 30000)!!)
            servers[id] = serve
            workers.execute(serve::run)
            call.resolve(JSObject().put("id", id).put("port", socket.localPort))
        } catch (error: Exception) {
            call.reject(error.message.toString())
        }
    }

    @PluginMethod
    fun serveExchange(call: PluginCall) {
        val host = call.getString("host")
        val tvIp = call.getString("tvIp")
        val serveId = call.getString("serveId", "")!!
        val pub = call.getString("public", "")!!
        if (!privateHost(host) || !privateHost(tvIp) || !Regex("[0-9a-f]{32}").matches(serveId) || !PUBLIC_KEY.matches(pub)) {
            call.reject("bad handoff request")
            return
        }
        try {
            val socket = ServerSocket(0, 5, InetAddress.getByName(host))
            val id = ids.getAndIncrement()
            val exchange = HandoffExchange(socket, tvIp!!, serveId, pub, call.getInt("ackWaitMs", 30000)!!.toLong(), workers) { event, values ->
                val payload = JSObject().put("id", id)
                values.forEach { (name, value) -> payload.put(name, value) }
                notifyListeners(event, payload)
            }
            exchanges[id] = exchange
            exchange.start()
            call.resolve(JSObject().put("id", id).put("port", socket.localPort))
        } catch (error: Exception) {
            call.reject(error.message.toString())
        }
    }

    @PluginMethod
    fun answerExchange(call: PluginCall) {
        val exchange = exchanges[call.getInt("id", 0)]
        val status = call.getInt("status", 0)!!
        if (exchange == null || status !in setOf(200, 202, 204, 410)) {
            call.reject("no such answer")
            return
        }
        exchange.answer(ExchangeAnswer(status, call.getString("body", "")!!, call.getString("ack", "")!!))
        call.resolve()
    }

    @PluginMethod
    fun stopServing(call: PluginCall) {
        val id = call.getInt("id", 0)
        servers.remove(id)?.stop()
        call.resolve(JSObject().put("fetched", exchanges.remove(id)?.stop() == true))
    }

    private val signIn = SignInListener({ context }) { answer ->
        emit("signin", 0, "data", answer)
        MainActivity.bringToFront(context)
    }

    @PluginMethod
    fun listenSignIn(call: PluginCall) {
        val path = call.getString("path", "")
        val port = call.getInt("port", 4794)!!
        // Samsung sends the browser back to its registered address only (sign-in.ts CALLBACK_PATH).
        if (path != SIGN_IN_PATH) {
            call.reject("bad path")
            return
        }
        if (signIn.listen(port)) call.resolve() else call.reject("port $port is taken by another app")
    }

    @PluginMethod
    fun stopSignIn(call: PluginCall) {
        signIn.close()
        call.resolve()
    }

    // The TV's REST answer, or what TizenShelf on it says of itself (docs/handoff.md, "Ready"): plain HTTP to a
    // private address on their two ports and paths only, through a socket, so the app can keep cleartext HTTP switched off everywhere else.
    @PluginMethod
    fun httpGet(call: PluginCall) {
        val url = call.getString("url", "")!!
        val timeout = call.getInt("timeoutMs", 2000)!!
        val match = TV_REST.matchEntire(url)
        if (match == null || !privateHost(match.groupValues[1])) {
            call.reject("Only the TV's own answers can be read")
            return
        }
        val (_, host, rest, _) = match.groupValues
        if (rest.isNotEmpty()) tvRest(call, host, "GET", "/api/v2/", timeout) else tvRest(call, host, "GET", "/ready", timeout, READY_PORT)
    }

    // TizenShelf on the TV, by the same port: asked for (GET) or opened (POST); no other app and no other path.
    @PluginMethod
    fun tvApp(call: PluginCall) {
        val host = call.getString("host")
        val id = call.getString("id")
        val method = call.getString("method")
        val allowed = (id == STORE_APP && method in setOf("GET", "POST")) || (id in APPS_IDS && method == "GET")
        if (!privateHost(host) || !allowed) {
            call.reject("Only TizenShelf and Apps on a TV on the home network can be asked")
            return
        }
        tvRest(call, host!!, method!!, "/api/v2/applications/$id", call.getInt("timeoutMs", 2000)!!)
    }

    /** One call to the TV's REST port, or TizenShelf's, bounded in length and, as a whole, in time. */
    private fun tvRest(call: PluginCall, host: String, method: String, path: String, timeout: Int, port: Int = 8001) {
        workers.execute {
            try {
                Socket().use { socket ->
                    val end = SystemClock.elapsedRealtime() + timeout
                    socket.connect(InetSocketAddress(host, port), timeout)
                    socket.getOutputStream()
                        .write("$method $path HTTP/1.0\r\nHost: $host:$port\r\nContent-Length: 0\r\n\r\n".toByteArray(Charsets.ISO_8859_1))
                    val bytes = ByteArrayOutputStream()
                    val buffer = ByteArray(4096)
                    val input = socket.getInputStream()
                    while (bytes.size() < MAX_TV_ANSWER) {
                        val left = end - SystemClock.elapsedRealtime()
                        if (left <= 0) throw SocketTimeoutException("the TV took too long")
                        socket.soTimeout = left.toInt()
                        val read = input.read(buffer)
                        if (read <= 0) break
                        bytes.write(buffer, 0, read)
                    }
                    val text = String(bytes.toByteArray(), Charsets.UTF_8)
                    val split = text.indexOf("\r\n\r\n")
                    val status = if (text.startsWith("HTTP/") && text.length > 12) text.substring(9, 12).toInt() else 0
                    call.resolve(JSObject().put("status", status).put("body", if (split < 0) "" else text.substring(split + 4)))
                }
            } catch (error: Exception) {
                call.reject(error.message.toString(), "EHOSTUNREACH")
            }
        }
    }

    // Samsung's certificate request: https to their service only; the answer comes back as base64.
    @PluginMethod
    fun httpPost(call: PluginCall) {
        workers.execute {
            try {
                val url = URL(call.getString("url", ""))
                if (url.protocol != "https" || url.host != SAMSUNG_HOST) {
                    call.reject("Only Samsung's certificate service can be called")
                    return@execute
                }
                val connection = url.openConnection() as HttpURLConnection
                connection.connectTimeout = 30000
                connection.readTimeout = 60000
                connection.requestMethod = "POST"
                val headers = call.getObject("headers", JSObject())!!
                for (name in headers.keys()) connection.setRequestProperty(name, headers.getString(name))
                connection.doOutput = true
                connection.outputStream.write(decode(call.getString("body", "")!!))
                val status = connection.responseCode
                val input: InputStream? = if (status >= 400) connection.errorStream else connection.inputStream
                val bytes = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (input != null && bytes.size() < 1024 * 1024) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    bytes.write(buffer, 0, read)
                }
                call.resolve(JSObject().put("status", status).put("body", encode(bytes.toByteArray(), bytes.size())))
            } catch (error: Exception) {
                call.reject(error.message.toString(), "EHOSTUNREACH")
            }
        }
    }

    // The phone's IPv4 addresses with their netmasks, so the page can tell which one the TV can reach.
    // Mobile data and VPNs are left out: both often have a home-network address (10.x), and no TV is
    // on them.
    @PluginMethod
    fun interfaces(call: PluginCall) {
        val list = JSArray()
        try {
            val connectivity = context.getSystemService(ConnectivityManager::class.java)
            @Suppress("DEPRECATION") // getAllNetworks: the callback-based replacement cannot answer at once
            val elsewhere = connectivity.allNetworks.mapNotNull { network ->
                val capabilities = connectivity.getNetworkCapabilities(network)
                val link = connectivity.getLinkProperties(network)
                if (capabilities != null && link != null &&
                    (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
                ) {
                    link.interfaceName
                } else {
                    null
                }
            }.toSet()
            for (network in NetworkInterface.getNetworkInterfaces()) {
                if (network.name in elsewhere) continue
                for (entry in network.interfaceAddresses) {
                    if (entry.address !is Inet4Address) continue
                    val prefix = entry.networkPrefixLength.toInt()
                    val mask = if (prefix == 0) 0L else (0xffffffffL shl (32 - prefix)) and 0xffffffffL
                    val item = JSObject()
                    item.put("family", "IPv4")
                    item.put("internal", network.isLoopback)
                    item.put("address", entry.address.hostAddress)
                    item.put("netmask", "${(mask shr 24) and 255}.${(mask shr 16) and 255}.${(mask shr 8) and 255}.${mask and 255}")
                    list.put(item)
                }
            }
        } catch (ignored: Exception) {
        }
        call.resolve(JSObject().put("list", list))
    }
}
