package dev.vadyanik.pepeguesser;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/** Background thread: finds chunks Bobby has saved since last time and sends the ones the site lacks. */
final class Uploader extends Thread {
	enum State { WAITING, WORKING, IDLE, OFFLINE, REFUSED }

	private static final Pattern REGION = Pattern.compile("r\\.(-?\\d+)\\.(-?\\d+)\\.mca");
	private static final int BATCH = 96;
	private static final int BATCH_BYTES = 24 << 20;
	private static final long PAUSE = Long.getLong("pepeguesser.pause", 1000);
	private static final long SCAN = Long.getLong("pepeguesser.scan", 60_000);

	private final Config config;
	private final Path bobby;
	private final String player;
	private final Path sentFile = Config.DIR.resolve("sent.dat");
	/** Region path inside .bobby to the save time of every chunk already dealt with. */
	private final Map<String, int[]> sent = new HashMap<>();
	private final Map<String, Long> scanned = new HashMap<>();
	private final Object wake = new Object();
	private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
	private long startAt = Long.MAX_VALUE;
	private volatile boolean renamed;

	volatile State state = State.WAITING;
	volatile String reason = "";
	volatile int total;
	volatile int queue;

	Uploader(Config config, Path bobby, String player) {
		super("pepeguesser-upload");
		this.config = config;
		this.bobby = bobby;
		this.player = player;
		setDaemon(true);
		setPriority(MIN_PRIORITY);
	}

	/** Lets the thread work after the delay. Later calls never postpone it. */
	void begin(long delay) {
		synchronized (wake) {
			startAt = Math.min(startAt, System.currentTimeMillis() + delay);
			wake.notifyAll();
		}
	}

	void worldNamed() {
		renamed = true;
		synchronized (wake) {
			wake.notifyAll();
		}
	}

	@Override
	public void run() {
		loadSent();
		try {
			while (true) {
				synchronized (wake) {
					while (System.currentTimeMillis() < startAt) wake.wait(Math.min(startAt - System.currentTimeMillis(), 3_600_000));
				}
				long pause = SCAN;
				if (config.enabled) {
					try {
						state = State.WORKING;
						if (renamed) sendNames();
						scan();
						state = State.IDLE;
					} catch (Refused e) {
						state = State.REFUSED;
						reason = e.getMessage();
						pause = e.status == 429 || e.status == 503 ? 60_000 : 30 * 60_000;
						Pepeguesser.LOG.warn("The site refused chunks: {} {}", e.status, reason);
					} catch (IOException e) {
						state = State.OFFLINE;
						pause = 2 * 60_000;
						Pepeguesser.LOG.info("The site is unavailable: {}", e.toString());
					} catch (RuntimeException e) {
						state = State.OFFLINE;
						pause = 5 * 60_000;
						Pepeguesser.LOG.error("Could not process the Bobby cache", e);
					}
				}
				synchronized (wake) {
					long until = System.currentTimeMillis() + pause;
					while (System.currentTimeMillis() < until && !(renamed && state == State.IDLE)) wake.wait(Math.max(1, until - System.currentTimeMillis()));
				}
			}
		} catch (InterruptedException e) {
			// the game is closing
		}
	}

	private static List<Path> list(Path dir) throws IOException {
		if (!Files.isDirectory(dir)) return List.of();
		try (Stream<Path> s = Files.list(dir)) {
			return s.sorted().toList();
		}
	}

	/** Bobby names the folder after the server address, percent-encoded if the file system objects. */
	static boolean isPepeLand(String address) {
		String host = address;
		try {
			host = URLDecoder.decode(address, StandardCharsets.UTF_8);
		} catch (IllegalArgumentException e) {
			// not encoded
		}
		host = host.toLowerCase(Locale.ROOT).replaceFirst(":\\d+$", "").replaceFirst("\\.$", "");
		return host.equals("pepeland.net") || host.endsWith(".pepeland.net");
	}

	private record World(String seed, String dim, Path dir) {}

	private List<World> worlds() throws IOException {
		List<World> out = new ArrayList<>();
		for (Path server : list(bobby)) {
			if (!isPepeLand(server.getFileName().toString())) continue;
			for (Path seed : list(server)) {
				String s = seed.getFileName().toString();
				// "0" means Bobby could not tell worlds apart, so that folder mixes them
				if (!s.matches("-?\\d{1,20}") || s.equals("0")) continue;
				for (Path space : list(seed)) for (Path dim : list(space)) if (Files.isDirectory(dim)) out.add(new World(s, space.getFileName() + ":" + dim.getFileName(), dim));
			}
		}
		return out;
	}

	private String name(World w) {
		return config.worldName(w.seed, w.dim);
	}

	private void sendNames() throws IOException, InterruptedException, Refused {
		for (World w : worlds()) if (name(w) != null) have(w, new JsonArray());
		renamed = false;
	}

	private record Job(World world, Path file, String key, int rx, int rz, long modified) {}

	private void scan() throws IOException, InterruptedException, Refused {
		List<Job> jobs = new ArrayList<>();
		int waiting = 0;
		for (World w : worlds()) {
			if ("Лобби".equals(name(w))) continue;
			for (Path f : list(w.dir)) {
				Matcher m = REGION.matcher(f.getFileName().toString());
				if (!m.matches()) continue;
				String key = bobby.relativize(f).toString().replace('\\', '/');
				long modified = Files.getLastModifiedTime(f).toMillis();
				if (scanned.getOrDefault(key, -1L) == modified) continue;
				int[] done = sent.getOrDefault(key, new int[1024]);
				int n = 0;
				try (Region r = new Region(f)) {
					for (int i = 0; i < 1024; i++) if (r.times[i] != 0 && r.times[i] != done[i]) n++;
				}
				if (n == 0) scanned.put(key, modified);
				else jobs.add(new Job(w, f, key, Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), modified));
				waiting += n;
			}
		}
		queue = waiting;
		try {
			for (Job j : jobs) {
				if (!config.enabled) return;
				if (send(j)) scanned.put(j.key, j.modified);
			}
		} finally {
			queue = 0;
			if (!jobs.isEmpty()) saveSent();
		}
	}

	/** Returns false if some chunks could not be read and need another try. */
	private boolean send(Job j) throws IOException, InterruptedException, Refused {
		int[] done = sent.computeIfAbsent(j.key, k -> new int[1024]);
		try (Region r = new Region(j.file)) {
			List<Integer> fresh = new ArrayList<>();
			JsonArray ask = new JsonArray();
			for (int i = 0; i < 1024; i++) {
				if (r.times[i] == 0 || r.times[i] == done[i]) continue;
				fresh.add(i);
				JsonArray c = new JsonArray();
				c.add(j.rx * 32 + (i & 31));
				c.add(j.rz * 32 + (i >> 5));
				c.add(Integer.toUnsignedLong(r.times[i]));
				ask.add(c);
			}
			if (fresh.isEmpty()) return true;
			boolean[] want = new boolean[fresh.size()];
			for (JsonElement e : have(j.world, ask).getAsJsonArray("want")) want[e.getAsInt()] = true;
			for (int k = 0; k < want.length; k++) if (!want[k]) {
				done[fresh.get(k)] = r.times[fresh.get(k)];
				queue--;
			}

			boolean complete = true;
			List<Integer> batch = new ArrayList<>();
			ByteArrayOutputStream body = new ByteArrayOutputStream();
			for (int k = 0; k < want.length; k++) {
				if (want[k]) {
					int i = fresh.get(k), x = j.rx * 32 + (i & 31), z = j.rz * 32 + (i >> 5);
					byte[] nbt = r.chunk(i, x, z);
					if (nbt == null) {
						complete = false;
						queue--;
					} else {
						DataOutputStream d = new DataOutputStream(body);
						d.writeInt(x);
						d.writeInt(z);
						d.writeInt(r.times[i]);
						d.writeInt(nbt.length);
						d.write(nbt);
						batch.add(i);
					}
				}
				if (!batch.isEmpty() && (batch.size() == BATCH || body.size() > BATCH_BYTES || k == want.length - 1)) {
					if (!config.enabled) return false;
					upload(j.world, body.toByteArray());
					for (int i : batch) done[i] = r.times[i];
					total += batch.size();
					queue -= batch.size();
					batch.clear();
					body.reset();
					Thread.sleep(PAUSE);
				}
			}
			return complete;
		}
	}

	// ---------- the site ----------

	static final class Refused extends Exception {
		final int status;

		Refused(int status, String message) {
			super(message);
			this.status = status;
		}
	}

	private JsonObject meta(World w) {
		JsonObject o = new JsonObject();
		o.addProperty("seed", w.seed);
		o.addProperty("dim", w.dim);
		if (name(w) != null) o.addProperty("name", name(w));
		return o;
	}

	private JsonObject have(World w, JsonArray chunks) throws IOException, InterruptedException, Refused {
		JsonObject o = meta(w);
		o.add("chunks", chunks);
		return post("/api/have", o.toString().getBytes(StandardCharsets.UTF_8));
	}

	private void upload(World w, byte[] chunks) throws IOException, InterruptedException, Refused {
		byte[] head = meta(w).toString().getBytes(StandardCharsets.UTF_8);
		ByteArrayOutputStream out = new ByteArrayOutputStream(chunks.length / 6);
		try (DataOutputStream d = new DataOutputStream(new GZIPOutputStream(out, 1 << 16))) {
			d.writeBytes("PGU1");
			d.writeShort(head.length);
			d.write(head);
			d.write(chunks);
		}
		post("/api/upload", out.toByteArray());
	}

	private JsonObject post(String path, byte[] body) throws IOException, InterruptedException, Refused {
		HttpRequest request = HttpRequest.newBuilder(URI.create(config.server() + path))
				.timeout(Duration.ofMinutes(3)).header("X-Token", config.token).header("X-Name", player).header("User-Agent", "pepeguesser-mod")
				.POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
		HttpResponse<String> r = http.send(request, HttpResponse.BodyHandlers.ofString());
		JsonObject answer;
		try {
			answer = JsonParser.parseString(r.body()).getAsJsonObject();
		} catch (RuntimeException e) {
			answer = null;
		}
		if (r.statusCode() == 200 && answer != null) return answer;
		// a proxy page instead of our answer means the site is down, not that it said no
		if (answer == null || !answer.has("error")) throw new IOException("HTTP " + r.statusCode());
		throw new Refused(r.statusCode(), answer.get("error").getAsString());
	}

	// ---------- what has been sent ----------

	private void loadSent() {
		if (!Files.exists(sentFile)) return;
		try (DataInputStream in = new DataInputStream(new GZIPInputStream(new ByteArrayInputStream(Files.readAllBytes(sentFile))))) {
			for (int n = in.readInt(); n > 0; n--) {
				String key = in.readUTF();
				int[] t = new int[1024];
				for (int i = 0; i < 1024; i++) t[i] = in.readInt();
				sent.put(key, t);
			}
		} catch (IOException e) {
			// not a loss: the site will say it already has those chunks
			Pepeguesser.LOG.warn("Could not read {}", sentFile, e);
			sent.clear();
		}
	}

	private void saveSent() {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		try {
			try (DataOutputStream d = new DataOutputStream(new GZIPOutputStream(out))) {
				d.writeInt(sent.size());
				for (Map.Entry<String, int[]> e : sent.entrySet()) {
					d.writeUTF(e.getKey());
					for (int t : e.getValue()) d.writeInt(t);
				}
			}
			Config.write(sentFile, out.toByteArray());
		} catch (IOException e) {
			Pepeguesser.LOG.warn("Could not save {}", sentFile, e);
		}
	}
}
