// SPDX-License-Identifier: GPL-3.0-only
// The phone's server of the second handoff exchange (docs/handoff.md) against the recorded exchange, which
// packages/installer's server and the desktop's are tested against too.
package io.github.tizenshelf.tizenshelf.installer

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class HandoffExchangeTest {
    private val recorded = JSONObject(File(System.getProperty("core.fixtures"), "handoff-exchange.json").readText())
    private val serveId = recorded.getString("serveId")
    private val workers = Executors.newCachedThreadPool()
    private val events = LinkedBlockingQueue<Map<String, String>>()
    private val loopback = InetAddress.getByName("127.0.0.1")

    @After fun stop() {
        workers.shutdownNow()
    }

    private fun serve(tvIp: String = "127.0.0.1", ackWaitMs: Long = 60_000): Pair<HandoffExchange, Int> {
        val socket = ServerSocket(0, 5, loopback)
        val pub = recorded.getJSONObject("installer").getString("public")
        val exchange = HandoffExchange(socket, tvIp, serveId, pub, ackWaitMs, workers) { event, values -> events.add(values + ("type" to event)) }
        exchange.start()
        return exchange to socket.localPort
    }

    private fun nextEvent(): Map<String, String>? = events.poll(5, TimeUnit.SECONDS)

    /** The status and the body of one request. */
    private fun http(port: Int, method: String, path: String, body: String = ""): Pair<Int, String> = Socket(loopback, port).use {
        it.getOutputStream().write("$method $path HTTP/1.1\r\nContent-Length: ${body.length}\r\n\r\n$body".toByteArray())
        val text = it.getInputStream().readBytes().toString(Charsets.UTF_8)
        text.substring(9, 12).toInt() to text.substringAfter("\r\n\r\n")
    }

    @Test
    fun theServerAnswersAsRecorded() {
        val cases = recorded.getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            val name = case.getString("name")
            val (exchange, port) = serve()
            var fetched = false
            val steps = case.getJSONArray("steps")
            for (j in 0 until steps.length()) {
                val step = steps.getJSONObject(j)
                val answered = step.optJSONObject("request")?.let { request ->
                    workers.submit(Callable { http(port, request.getString("method"), request.getString("path"), request.optString("body")) })
                }
                step.optJSONObject("event")?.let { event ->
                    if (event.getString("type") == "fetched") {
                        fetched = true
                    } else {
                        assertEquals(name, event.keys().asSequence().associateWith(event::getString), nextEvent())
                    }
                }
                step.optJSONObject("answer")?.let {
                    exchange.answer(ExchangeAnswer(it.getInt("status"), it.optString("body"), it.optString("ack")))
                }
                step.optJSONObject("response")?.let {
                    assertEquals(name, it.getInt("status") to it.getString("body"), answered!!.get(5, TimeUnit.SECONDS))
                }
            }
            assertEquals(name, fetched, exchange.stop())
            assertTrue("$name: $events", events.isEmpty())
        }
    }

    @Test
    fun itIsForTheTvAloneAndWantsItsAcknowledgement() {
        val (elsewhere, port) = serve(tvIp = "10.0.0.9")
        assertEquals(403, http(port, "GET", "/handoff/$serveId").first)
        assertEquals("contested", nextEvent()?.get("type"))
        assertFalse(elsewhere.stop())

        val (silent, silentPort) = serve(ackWaitMs = 10)
        silent.answer(ExchangeAnswer(200, "sealed", "00"))
        assertEquals(200 to "sealed", http(silentPort, "GET", "/handoff/$serveId"))
        assertEquals("contested", nextEvent()?.get("type"))
        assertTrue(silent.stop())
    }
}
