// SPDX-License-Identifier: GPL-3.0-only
// Samsung's answer is taken once, and no other text that reaches the port ends the wait for it.
package io.github.tizenshelf.tizenshelf.installer

import android.text.TextUtils
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class SignInListenerTest {
    private val answers = LinkedBlockingQueue<String>()
    private val context = RuntimeEnvironment.getApplication()
    private val listener = SignInListener({ context }, answers::add)
    private val port = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }

    @After fun stop() = listener.shutdown()

    private fun http(request: String, body: String = ""): String = Socket("127.0.0.1", port).use {
        it.getOutputStream().write("$request HTTP/1.1\r\nHost: localhost:$port\r\nContent-Length: ${body.length}\r\n\r\n$body".toByteArray())
        it.getInputStream().readBytes().toString(Charsets.UTF_8)
    }

    @Test
    fun onlySamsungsAnswerEndsTheWait() {
        assertTrue(listener.listen(port))
        val wrong = TextUtils.htmlEncode(context.getString(R.string.paste_wrong))
        for (page in listOf(http("GET /signin/callback?x=1"), http("POST /signin/callback", "code=%7B%22error%22%3A1%7D"))) {
            assertTrue(page, page.startsWith("HTTP/1.1 400") && wrong in page && "<textarea" in page)
        }
        assertTrue(http("POST /signin/callback", "code=%7B%22access_token%22%3A%22T%22%2C%22userId%22%3A7%7D").startsWith("HTTP/1.1 200"))
        assertEquals("{\"access_token\":\"T\",\"userId\":7}", answers.poll(5, TimeUnit.SECONDS))
        assertTrue("nothing else was taken", answers.isEmpty())
        ServerSocket(port, 1, InetAddress.getByName("127.0.0.1")).close()
    }

    @Test
    fun theAnswerIsKnownInEachFormTheEngineReads() {
        for (text in listOf(
            "{\"access_token\":\"T\",\"userId\":\"U\"}",
            " {\"accessToken\":\"T\",\"user_id\":7} ",
            "http://localhost:4794/signin/callback?access_token=T&userId=U",
            "http://localhost:4794/signin/callback?code=%7B%22access_token%22%3A%22T%22%2C%22userId%22%3A%22U%22%7D",
        )) assertTrue(text, isAnswer(text))
        for (text in listOf(
            "",
            "null",
            "[]",
            "{\"access_token\":\"T\"}",
            "http://localhost:4794/signin/callback?x=1",
            "http://localhost:4794/signin/callback?access_token=T&userId=",
            "http://localhost:4794/signin/callback?code=x&access_token=T&userId=U",
        )) assertFalse(text, isAnswer(text))
    }
}
