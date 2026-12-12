// SPDX-License-Identifier: GPL-3.0-only
// Raw TCP for the installer page: sockets to the TV's sdbd, a one-shot server for the certificate handoff,
// the two HTTP calls the installer needs (the TV's REST answer, Samsung's certificate request) and the
// phone's network addresses. The page may only reach what the installer needs: private-network addresses
// on the TV's ports, and Samsung's certificate service over https.
package io.github.tizenshelf.tizenshelf.installer;

import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

@CapacitorPlugin(name = "Tcp")
public class TcpSocketPlugin extends Plugin {
  private static final int CONNECT_TIMEOUT_MS = 5000;
  private static final int READ_TIMEOUT_MS = 60000;
  private static final int CLIENT_TIMEOUT_MS = 3000;
  private static final int MAX_LINE = 2048;
  private static final int MAX_HEADERS = 32;
  private static final int MAX_BODY = 256;
  private static final String SAMSUNG_HOST = "svdca.samsungqbe.com";

  private final AtomicInteger ids = new AtomicInteger(1);
  private final Map<Integer, Conn> sockets = new ConcurrentHashMap<>();
  private final Map<Integer, Serve> servers = new ConcurrentHashMap<>();
  private final ExecutorService workers = Executors.newCachedThreadPool();

  // One writer thread per socket keeps the order of the packets, and a failed write is reported.
  private static class Conn {
    final Socket socket;
    final ExecutorService writer = Executors.newSingleThreadExecutor();
    volatile boolean closing = false;

    Conn(Socket socket) {
      this.socket = socket;
    }

    void shutdown() {
      closing = true;
      writer.shutdownNow();
      try {
        socket.close();
      } catch (Exception ignored) {
      }
    }

    // What the page wrote still goes out first: sdbd must get the closing packet, not a reset it
    // may still hold when the next connection comes.
    void closeAfterWrites() {
      closing = true;
      try {
        writer.execute(this::shutdown);
      } catch (Exception alreadyClosed) {
        shutdown();
      }
    }
  }

  private static byte[] decode(String text) {
    return Base64.decode(text, Base64.NO_WRAP);
  }

  private static String encode(byte[] data, int length) {
    return Base64.encodeToString(data, 0, length, Base64.NO_WRAP);
  }

  // The TV and the phone are on the same private network: nothing else is a place this page may talk to.
  private static boolean privateHost(String host) {
    try {
      if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
      InetAddress address = InetAddress.getByName(host);
      // 10/8, 172.16/12 and 192.168/16 only: the same rule as the store's (docs/handoff.md).
      return address instanceof Inet4Address && address.isSiteLocalAddress();
    } catch (Exception error) {
      return false;
    }
  }

  private void emit(String event, int id, String key, String value) {
    JSObject payload = new JSObject();
    payload.put("id", id);
    if (key != null) payload.put(key, value);
    notifyListeners(event, payload);
  }

  private ConnectivityManager.NetworkCallback networks;

  // A network that comes, goes or changes its addresses is reported as "network": on the find step
  // the page searches again, so joining Wi-Fi is all the person has to do. Local-only Wi-Fi counts.
  @Override
  public void load() {
    networks = new ConnectivityManager.NetworkCallback() {
      @Override
      public void onAvailable(Network network) {
        notifyListeners("network", new JSObject());
      }

      @Override
      public void onLost(Network network) {
        notifyListeners("network", new JSObject());
      }

      @Override
      public void onLinkPropertiesChanged(Network network, LinkProperties link) {
        notifyListeners("network", new JSObject());
      }
    };
    getContext().getSystemService(ConnectivityManager.class).registerNetworkCallback(
      new NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
      networks
    );
  }

  @Override
  protected void handleOnDestroy() {
    getContext().getSystemService(ConnectivityManager.class).unregisterNetworkCallback(networks);
    for (Conn conn : sockets.values()) conn.shutdown();
    sockets.clear();
    for (Serve serve : servers.values()) serve.stop();
    servers.clear();
    closeSignIn();
    workers.shutdownNow();
  }

  // Connects to the TV's sdbd and starts reading; every piece that arrives is sent to the page as "data".
  @PluginMethod
  public void connect(final PluginCall call) {
    final String host = call.getString("host");
    final int port = call.getInt("port", 0);
    if (!privateHost(host) || port != 26101) {
      call.reject("Only the TV's sdb port can be reached", "EHOSTUNREACH");
      return;
    }
    workers.execute(() -> {
      Socket socket = new Socket();
      try {
        socket.connect(new InetSocketAddress(host, port), CONNECT_TIMEOUT_MS);
        socket.setTcpNoDelay(true);
        socket.setSoTimeout(READ_TIMEOUT_MS);
      } catch (Exception error) {
        try {
          socket.close();
        } catch (Exception ignored) {
        }
        String code = error instanceof SocketTimeoutException ? "EHOSTUNREACH" : "ECONNREFUSED";
        call.reject(String.valueOf(error.getMessage()), code);
        return;
      }
      final int id = ids.getAndIncrement();
      final Conn conn = new Conn(socket);
      sockets.put(id, conn);
      JSObject answer = new JSObject();
      answer.put("id", id);
      call.resolve(answer);
      byte[] buffer = new byte[8192];
      try {
        InputStream in = socket.getInputStream();
        while (true) {
          int read;
          try {
            read = in.read(buffer);
          } catch (SocketTimeoutException idle) {
            continue; // quiet is not an error; the page's own timers decide
          }
          if (read < 0) break;
          emit("data", id, "data", encode(buffer, read));
        }
      } catch (Exception error) {
        if (!conn.closing) emit("error", id, "message", String.valueOf(error.getMessage()));
      }
      sockets.remove(id);
      conn.closeAfterWrites();
      emit("close", id, null, null);
    });
  }

  @PluginMethod
  public void write(final PluginCall call) {
    final Conn conn = sockets.get(call.getInt("id", 0));
    final byte[] data = decode(call.getString("data", ""));
    if (conn == null) {
      call.reject("closed", "ECONNRESET");
      return;
    }
    try {
      conn.writer.execute(() -> {
        try {
          OutputStream out = conn.socket.getOutputStream();
          out.write(data);
          out.flush();
          call.resolve();
        } catch (Exception error) {
          call.reject(String.valueOf(error.getMessage()), "ECONNRESET");
          conn.shutdown();
        }
      });
    } catch (Exception rejected) {
      call.reject("closed", "ECONNRESET");
    }
  }

  // Closes this side once the queued writes are out; the TV's close comes back as "close".
  @PluginMethod
  public void end(final PluginCall call) {
    final Conn conn = sockets.get(call.getInt("id", 0));
    if (conn == null) {
      call.resolve();
      return;
    }
    try {
      conn.writer.execute(() -> {
        try {
          conn.socket.shutdownOutput();
        } catch (Exception ignored) {
        }
        call.resolve();
      });
    } catch (Exception closed) {
      call.resolve();
    }
  }

  @PluginMethod
  public void close(PluginCall call) {
    Conn conn = sockets.remove(call.getInt("id", 0));
    if (conn != null) conn.closeAfterWrites();
    call.resolve();
  }

  // One-shot server for docs/handoff.md: the TV fetches the sealed certificate and acknowledges with an HMAC.
  private class Serve {
    final int id;
    final ServerSocket server;
    final String tvIp;
    final String serveId;
    final byte[] key;
    final byte[] body;
    final int ackWaitMs;
    volatile boolean finished = false;
    volatile boolean done = false;
    volatile boolean contested = false;
    volatile boolean notNeeded = false;

    Serve(int id, ServerSocket server, String tvIp, String serveId, byte[] key, byte[] body, int ackWaitMs) {
      this.id = id;
      this.server = server;
      this.tvIp = tvIp;
      this.serveId = serveId;
      this.key = key;
      this.body = body;
      this.ackWaitMs = ackWaitMs;
    }

    void stop() {
      try {
        server.close();
      } catch (Exception ignored) {
      }
    }

    void contest() {
      if (contested || done) return;
      contested = true;
      emit("contested", id, null, null);
    }

    void run() {
      while (!server.isClosed()) {
        try {
          final Socket client = server.accept();
          workers.execute(() -> handle(client));
        } catch (Exception closed) {
          return;
        }
      }
    }

    // A bounded line: nothing a client sends can grow without limit.
    private String line(InputStream in) throws Exception {
      StringBuilder text = new StringBuilder();
      while (text.length() < MAX_LINE) {
        int next = in.read();
        if (next < 0 || next == '\n') return text.toString().replace("\r", "");
        text.append((char) next);
      }
      throw new java.io.IOException("line too long");
    }

    void handle(Socket client) {
      try {
        client.setSoTimeout(CLIENT_TIMEOUT_MS);
        InputStream in = client.getInputStream();
        String request = line(in);
        int length = 0;
        for (int i = 0; i < MAX_HEADERS; i++) {
          String header = line(in);
          if (header.isEmpty()) break;
          if (header.toLowerCase().startsWith("content-length:")) length = Integer.parseInt(header.substring(15).trim());
        }
        String[] parts = request.split(" ");
        String method = parts.length > 0 ? parts[0] : "";
        String path = parts.length > 1 ? parts[1] : "";
        String base = "/handoff/" + serveId;
        boolean fromTv = client.getInetAddress().getHostAddress().equals(tvIp);
        int status = 404;
        byte[] payload = new byte[0];
        if (method.equals("GET") && path.equals(base)) {
          if (!fromTv) {
            status = 403;
            contest();
          } else if (finished) {
            status = 410;
            contest();
          } else {
            status = 200;
            payload = body;
          }
        } else if (method.equals("POST") && path.equals(base + "/ack")) {
          if (!fromTv || !finished || length > MAX_BODY) {
            status = 403;
            contest();
          } else {
            byte[] raw = new byte[length];
            int got = 0;
            while (got < length) {
              int read = in.read(raw, got, length - got);
              if (read < 0) break;
              got += read;
            }
            String text = new String(raw, 0, got, StandardCharsets.UTF_8);
            java.util.regex.Matcher match = java.util.regex.Pattern.compile("\"mac\"\\s*:\\s*\"([0-9a-f]{64})\"").matcher(text);
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            String expected = hex(mac.doFinal(("ack" + serveId).getBytes(StandardCharsets.UTF_8)));
            String expectedNotNeeded = hex(mac.doFinal(("notneeded" + serveId).getBytes(StandardCharsets.UTF_8)));
            byte[] given = match.find() ? match.group(1).getBytes(StandardCharsets.UTF_8) : new byte[0];
            if (MessageDigest.isEqual(given, expected.getBytes(StandardCharsets.UTF_8))) {
              status = 204;
              done = true;
            } else if (MessageDigest.isEqual(given, expectedNotNeeded.getBytes(StandardCharsets.UTF_8))) {
              status = 204;
              done = true;
              notNeeded = true;
            } else {
              status = 403;
              contest();
            }
          }
        }
        OutputStream out = client.getOutputStream();
        String head = "HTTP/1.1 " + status + " X\r\ncontent-type: application/json\r\nconnection: close\r\ncontent-length: " + payload.length + "\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        out.write(payload);
        out.flush();
        // Finished means the TV got all of it: only then is a second fetch a second fetch.
        if (status == 200 && !finished) {
          finished = true;
          emit("fetched", id, null, null);
          workers.execute(() -> {
            try {
              Thread.sleep(ackWaitMs);
            } catch (InterruptedException ignored) {
            }
            if (!done) contest();
          });
        }
        if (status == 204) emit(notNeeded ? "notneeded" : "acked", id, null, null);
      } catch (Exception ignored) {
      } finally {
        try {
          client.close();
        } catch (Exception ignored) {
        }
      }
    }
  }

  private static String hex(byte[] bytes) {
    StringBuilder text = new StringBuilder();
    for (byte value : bytes) text.append(String.format("%02x", value & 255));
    return text.toString();
  }

  @PluginMethod
  public void serveOnce(final PluginCall call) {
    final String host = call.getString("host");
    final String tvIp = call.getString("tvIp");
    final String serveId = call.getString("serveId", "");
    final String keyHex = call.getString("key", "");
    if (!privateHost(host) || !privateHost(tvIp) || !serveId.matches("[0-9a-f]{32}") || !keyHex.matches("[0-9a-f]{64}")) {
      call.reject("bad handoff request");
      return;
    }
    byte[] key = new byte[32];
    for (int i = 0; i < 32; i++) key[i] = (byte) Integer.parseInt(keyHex.substring(2 * i, 2 * i + 2), 16);
    try {
      ServerSocket socket = new ServerSocket(0, 5, InetAddress.getByName(host));
      int id = ids.getAndIncrement();
      Serve serve = new Serve(id, socket, tvIp, serveId, key, decode(call.getString("body", "")), call.getInt("ackWaitMs", 30000));
      servers.put(id, serve);
      workers.execute(serve::run);
      JSObject answer = new JSObject();
      answer.put("id", id);
      answer.put("port", socket.getLocalPort());
      call.resolve(answer);
    } catch (Exception error) {
      call.reject(String.valueOf(error.getMessage()));
    }
  }

  // Samsung's sign-in comes back to http://localhost:4794/<path> as a form post with the answer in `code`
  // (or as an address with the answer in its query). One answer, on the path with the nonce, on the loopback only.
  private final java.util.List<ServerSocket> signIn = new java.util.concurrent.CopyOnWriteArrayList<>();
  private final java.util.List<java.util.concurrent.Future<?>> signInLoops = new java.util.concurrent.CopyOnWriteArrayList<>();

  private void closeSignIn() {
    for (ServerSocket socket : signIn) {
      try {
        socket.close();
      } catch (Exception ignored) {
      }
    }
    // The port is free only once the accept() blocked on it has returned, a moment after the
    // close: wait for it, or a listen that follows at once finds the port taken.
    for (java.util.concurrent.Future<?> loop : signInLoops) {
      try {
        loop.get(1, java.util.concurrent.TimeUnit.SECONDS);
      } catch (Exception ignored) {
      }
    }
    signIn.clear();
    signInLoops.clear();
  }

  @PluginMethod
  public void listenSignIn(PluginCall call) {
    final String path = call.getString("path", "");
    final int port = call.getInt("port", 4794);
    // Samsung sends the browser back to its registered address only (sign-in.ts CALLBACK_PATH).
    if (!path.equals("/signin/callback")) {
      call.reject("bad path");
      return;
    }
    closeSignIn();
    for (String host : new String[] {"127.0.0.1", "::1"}) {
      final ServerSocket socket;
      try {
        socket = new ServerSocket(port, 5, InetAddress.getByName(host));
      } catch (Exception busy) {
        // A phone without ::1 is fine. A port another app holds is not: it would get Samsung's
        // redirect with the access token, so the sign-in is refused instead.
        String reason = String.valueOf(busy.getMessage());
        if (host.equals("127.0.0.1") || reason.contains("EADDRINUSE") || reason.contains("in use")) {
          closeSignIn();
          call.reject("port " + port + " is taken by another app");
          return;
        }
        continue;
      }
      signIn.add(socket);
      signInLoops.add(workers.submit(() -> {
        while (!socket.isClosed()) {
          try {
            final Socket client = socket.accept();
            workers.execute(() -> answerSignIn(client, path, port));
          } catch (Exception closed) {
            return;
          }
        }
      }));
    }
    call.resolve();
  }

  @PluginMethod
  public void stopSignIn(PluginCall call) {
    closeSignIn();
    call.resolve();
  }

  private void answerSignIn(Socket client, String path, int port) {
    try {
      client.setSoTimeout(CLIENT_TIMEOUT_MS);
      InputStream in = client.getInputStream();
      String[] request = readLine(in).split(" ");
      int length = 0;
      String host = "";
      for (int i = 0; i < MAX_HEADERS; i++) {
        String header = readLine(in);
        if (header.isEmpty()) break;
        String lower = header.toLowerCase();
        if (lower.startsWith("content-length:")) length = Integer.parseInt(header.substring(15).trim());
        if (lower.startsWith("host:")) host = header.substring(5).trim();
      }
      String method = request.length > 0 ? request[0] : "";
      String target = request.length > 1 ? request[1] : "";
      int mark = target.indexOf('?');
      boolean own = host.equals("localhost:" + port) || host.equals("127.0.0.1:" + port) || host.equals("[::1]:" + port);
      String answer = null;
      int status = 404;
      String page = "not found";
      if (own && (mark < 0 ? target : target.substring(0, mark)).equals(path)) {
        if (method.equals("GET") && mark >= 0) {
          answer = "http://localhost:" + port + target;
        } else if (method.equals("GET")) {
          status = 200;
          page = "<!doctype html><meta charset=utf-8><title>Samsung sign-in</title><p>Paste Samsung's whole answer here, or into the installer.</p>"
              + "<form method=post><textarea name=code rows=6 cols=40></textarea><p><button>Send</button></p></form>";
        } else if (method.equals("POST") && length > 0 && length <= 8192) {
          byte[] raw = new byte[length];
          int got = 0;
          while (got < length) {
            int read = in.read(raw, got, length - got);
            if (read < 0) break;
            got += read;
          }
          for (String field : new String(raw, 0, got, StandardCharsets.UTF_8).split("&")) {
            if (field.startsWith("code=")) answer = java.net.URLDecoder.decode(field.substring(5), "UTF-8");
          }
          if (answer == null) {
            status = 400;
            page = "bad request";
          }
        } else {
          status = 400;
          page = "bad request";
        }
        if (answer != null) {
          status = 200;
          // The app comes back over the sign-in tab by itself; should Android keep it behind, a
          // link takes the person back to it.
          page = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Signed in</title>"
              + "<p>Samsung's answer reached the installer. If it did not come to the front by itself: <a href=\"intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package="
              + getContext().getPackageName() + ";end\">Go back to the TizenShelf installer</a>.</p>";
        }
      }
      byte[] payload = page.getBytes(StandardCharsets.UTF_8);
      String head = "HTTP/1.1 " + status + " X\r\ncontent-type: text/html; charset=utf-8\r\nconnection: close\r\ncontent-length: " + payload.length + "\r\n\r\n";
      OutputStream out = client.getOutputStream();
      out.write(head.getBytes(StandardCharsets.ISO_8859_1));
      out.write(payload);
      out.flush();
      if (answer != null) {
        closeSignIn();
        emit("signin", 0, "data", answer);
        MainActivity.bringToFront(getContext());
      }
    } catch (Exception ignored) {
    } finally {
      try {
        client.close();
      } catch (Exception ignored) {
      }
    }
  }

  // A bounded line: nothing a client sends can grow without limit.
  private static String readLine(InputStream in) throws Exception {
    StringBuilder text = new StringBuilder();
    while (text.length() < MAX_LINE) {
      int next = in.read();
      if (next < 0 || next == '\n') return text.toString().replace("\r", "");
      text.append((char) next);
    }
    throw new java.io.IOException("line too long");
  }

  @PluginMethod
  public void stopServing(PluginCall call) {
    Serve serve = servers.remove(call.getInt("id", 0));
    if (serve != null) serve.stop();
    call.resolve();
  }

  // The TV's REST answer: plain HTTP to a private address on port 8001, through a socket, so the app can
  // keep cleartext HTTP switched off everywhere else.
  @PluginMethod
  public void httpGet(final PluginCall call) {
    final String url = call.getString("url", "");
    final int timeout = call.getInt("timeoutMs", 2000);
    final java.util.regex.Matcher match = java.util.regex.Pattern.compile("^http://([0-9.]+):8001(/api/v2/)$").matcher(url);
    if (!match.matches() || !privateHost(match.group(1))) {
      call.reject("Only the TV's REST answer can be read");
      return;
    }
    workers.execute(() -> {
      try (Socket socket = new Socket()) {
        socket.connect(new InetSocketAddress(match.group(1), 8001), timeout);
        socket.setSoTimeout(timeout);
        socket.getOutputStream().write(("GET " + match.group(2) + " HTTP/1.0\r\nHost: " + match.group(1) + ":8001\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        InputStream in = socket.getInputStream();
        while ((read = in.read(buffer)) > 0 && bytes.size() < 64 * 1024) bytes.write(buffer, 0, read);
        String text = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
        int split = text.indexOf("\r\n\r\n");
        int status = text.startsWith("HTTP/") && text.length() > 12 ? Integer.parseInt(text.substring(9, 12)) : 0;
        JSObject answer = new JSObject();
        answer.put("status", status);
        answer.put("body", split < 0 ? "" : text.substring(split + 4));
        call.resolve(answer);
      } catch (Exception error) {
        call.reject(String.valueOf(error.getMessage()), "EHOSTUNREACH");
      }
    });
  }

  // Samsung's certificate request: https to their service only; the answer comes back as base64.
  @PluginMethod
  public void httpPost(final PluginCall call) {
    workers.execute(() -> {
      try {
        URL url = new URL(call.getString("url", ""));
        if (!url.getProtocol().equals("https") || !url.getHost().equals(SAMSUNG_HOST)) {
          call.reject("Only Samsung's certificate service can be called");
          return;
        }
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(60000);
        connection.setRequestMethod("POST");
        JSObject headers = call.getObject("headers", new JSObject());
        for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
          String name = names.next();
          connection.setRequestProperty(name, headers.getString(name));
        }
        connection.setDoOutput(true);
        connection.getOutputStream().write(decode(call.getString("body", "")));
        int status = connection.getResponseCode();
        InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while (in != null && (read = in.read(buffer)) > 0 && bytes.size() < 1024 * 1024) bytes.write(buffer, 0, read);
        JSObject answer = new JSObject();
        answer.put("status", status);
        answer.put("body", encode(bytes.toByteArray(), bytes.size()));
        call.resolve(answer);
      } catch (Exception error) {
        call.reject(String.valueOf(error.getMessage()), "EHOSTUNREACH");
      }
    });
  }

  // The phone's IPv4 addresses with their netmasks, so the page can tell which one the TV can reach.
  // Mobile data is left out: a carrier's network often has a home-network address (10.x), and no
  // TV is on it.
  @PluginMethod
  public void interfaces(PluginCall call) {
    JSArray list = new JSArray();
    try {
      Set<String> mobile = new HashSet<>();
      ConnectivityManager connectivity = getContext().getSystemService(ConnectivityManager.class);
      for (Network network : connectivity.getAllNetworks()) {
        NetworkCapabilities capabilities = connectivity.getNetworkCapabilities(network);
        LinkProperties link = connectivity.getLinkProperties(network);
        if (capabilities != null && link != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) {
          mobile.add(link.getInterfaceName());
        }
      }
      for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
        if (mobile.contains(network.getName())) continue;
        for (InterfaceAddress entry : network.getInterfaceAddresses()) {
          if (!(entry.getAddress() instanceof Inet4Address)) continue;
          int prefix = entry.getNetworkPrefixLength();
          long mask = prefix == 0 ? 0 : (0xffffffffL << (32 - prefix)) & 0xffffffffL;
          JSObject item = new JSObject();
          item.put("family", "IPv4");
          item.put("internal", network.isLoopback());
          item.put("address", entry.getAddress().getHostAddress());
          item.put("netmask", ((mask >> 24) & 255) + "." + ((mask >> 16) & 255) + "." + ((mask >> 8) & 255) + "." + (mask & 255));
          list.put(item);
        }
      }
    } catch (Exception ignored) {
    }
    JSObject answer = new JSObject();
    answer.put("list", list);
    call.resolve(answer);
  }
}
