package dev.vadyanik.pepeguesser;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Map;
import java.util.TreeMap;
import net.fabricmc.loader.api.FabricLoader;

/** Settings and what the mod has learned about worlds, in config/pepeguesser/config.json. */
final class Config {
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();
	static final Path DIR = FabricLoader.getInstance().getConfigDir().resolve("pepeguesser");
	private static final Path FILE = DIR.resolve("config.json");

	boolean enabled = true;
	boolean introShown = false;
	String server = "https://pepeguesser.vadyanik.me";
	/** Identifies this contributor to the site. Whoever has it can send chunks under this name. */
	String token = "";
	/** "seed/dimension" to the world name shown in the tab list. */
	Map<String, String> worlds = new TreeMap<>();

	/** The site's address; a system property overrides it for testing. */
	String server() {
		return System.getProperty("pepeguesser.server", server);
	}

	static Config load() {
		Config c = null;
		try {
			if (Files.exists(FILE)) c = GSON.fromJson(Files.readString(FILE), Config.class);
		} catch (Exception e) {
			Pepeguesser.LOG.warn("Could not read {}, using defaults", FILE, e);
		}
		if (c == null) c = new Config();
		if (c.worlds == null) c.worlds = new TreeMap<>();
		if (c.server == null || c.server.isBlank()) c.server = new Config().server;
		if (c.token == null || c.token.length() < 32) {
			byte[] b = new byte[36];
			new SecureRandom().nextBytes(b);
			c.token = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
			c.save();
		}
		return c;
	}

	synchronized void save() {
		try {
			write(FILE, GSON.toJson(this).getBytes(java.nio.charset.StandardCharsets.UTF_8));
		} catch (IOException e) {
			Pepeguesser.LOG.warn("Could not save {}", FILE, e);
		}
	}

	/** Replaces a file in one step, so a crash cannot leave half of it. */
	static void write(Path file, byte[] data) throws IOException {
		Files.createDirectories(file.getParent());
		Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
		Files.write(tmp, data);
		Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
	}

	synchronized String worldName(String seed, String dim) {
		return worlds.get(seed + "/" + dim);
	}

	/** Returns true if this is news. */
	synchronized boolean learn(String seed, String dim, String name) {
		if (name.equals(worlds.put(seed + "/" + dim, name))) return false;
		save();
		return true;
	}
}
