package dev.vadyanik.pepeguesser;

import com.sun.net.httpserver.HttpServer;
import dev.vadyanik.pepeguesser.mixin.BiomeManagerAccessor;
import dev.vadyanik.pepeguesser.mixin.PlayerTabOverlayAccessor;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.stream.Stream;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.minecraft.network.chat.Component;

/** Sends a copy of a real Bobby cache (PG_BOBBY) to a running site (PG_SERVER) from a real client. */
@SuppressWarnings("UnstableApiUsage")
public class UploadTest implements FabricClientGameTest {
	@Override
	public void runTest(ClientGameTestContext context) {
		check("Ресурсы #1".equals(Pepeguesser.worldIn(Component.literal("PepeLand\nМир: §aРесурсы #1\nОнлайн: 5/100 · TPS: 20"))), "tab list world name");
		check("Торговля".equals(Pepeguesser.worldIn(Component.literal("Мир: \uE001 Торговля · Онлайн: 5"))), "tab list name after an icon");
		check(Pepeguesser.worldIn(Component.literal("Онлайн: 5/100")) == null, "no world name");
		for (String s : new String[] {"play.pepeland.net", "mc.pepeland.net:25565", "play.pepeland.net%3A25565", "PepeLand.net."}) check(Uploader.isPepeLand(s), s);
		for (String s : new String[] {"hypixel.net", "notpepeland.net", "pepeland.net.evil.com"}) check(!Uploader.isPepeLand(s), s);

		String mc263 = "{\"minecraft\":\"26.3\",\"version\":\"%s\",\"url\":\"%s\"}";
		check(Updates.message(mc263.formatted("1.1.0", ""), "1.1.0+mc26.3", "26.3", "https://a.b") == null, "same version is quiet");
		check(Updates.message(mc263.formatted("1.9.0", ""), "1.10.0+mc26.3", "26.3", "https://a.b") == null, "older version is quiet");
		check(Updates.message(mc263.formatted("2.0.0", ""), "1.1.0+mc26.3", "26.2", "https://a.b") == null, "other Minecraft is quiet");
		check(Updates.message("<html>", "1.1.0", "26.3", "https://a.b") == null, "broken answer is quiet");
		check(!Updates.message(mc263.formatted("2.0.0", "https://evil.com/x"), "1.1.0", "26.3", "https://a.b").toString().contains("evil"), "foreign link is ignored");

		HttpServer site;
		try {
			site = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		} catch (IOException e) {
			throw new AssertionError(e);
		}
		site.createContext("/api/mod", x -> {
			byte[] b = mc263.formatted("9.9.9", Updates.RELEASES + "tag/v9.9.9").getBytes(java.nio.charset.StandardCharsets.UTF_8);
			x.sendResponseHeaders(200, b.length);
			x.getResponseBody().write(b);
			x.close();
		});
		site.start();
		System.setProperty("pepeguesser.server", "http://127.0.0.1:" + site.getAddress().getPort());
		context.runOnClient(mc -> mc.options.languageCode = "ru_ru");
		context.runOnClient(mc -> mc.getLanguageManager().setSelected("ru_ru"));
		java.util.concurrent.CompletableFuture<Void> reload = context.computeOnClient(mc -> mc.reloadResourcePacks());
		context.waitFor(mc -> reload.isDone(), 1200);

		try (TestSingleplayerContext world = context.worldBuilder().create()) {
			context.waitFor(mc -> Updates.shown != null, 200);
			check(Updates.shown.getString().contains("9.9.9"), "update message: " + Updates.shown.getString());
			context.waitTicks(20);
			context.takeScreenshot("update");
			context.runOnClient(mc -> {
				check(((BiomeManagerAccessor) mc.level.getBiomeManager()).pepeguesser$seed() != 0, "seed accessor");
				((PlayerTabOverlayAccessor) mc.gui.hud.getTabList()).pepeguesser$header();
			});
		}

		System.clearProperty("pepeguesser.server");
		site.stop(0);

		Path bobby = context.computeOnClient(mc -> mc.gameDirectory.toPath().resolve(".bobby"));
		try {
			Path cache = bobby.resolve("play.pepeland.net");
			copy(Path.of(System.getenv("PG_BOBBY")), cache);
			// neither other servers nor the mixed "0" folder may leave the computer
			Path sample = first(cache);
			for (String other : new String[] {"hypixel.net/77/minecraft/overworld", "play.pepeland.net/0/minecraft/overworld"}) {
				Files.createDirectories(bobby.resolve(other));
				Files.copy(sample, bobby.resolve(other).resolve(sample.getFileName()));
			}
			Config config = Config.load();
			config.server = System.getenv("PG_SERVER");
			int all = run(config, bobby);
			check(all > 100, "sent " + all);
			check(run(config, bobby) == 0, "second run sends nothing");
			Files.delete(Config.DIR.resolve("sent.dat"));
			check(run(config, bobby) == 0, "the site already has everything");
			touch(sample);
			check(run(config, bobby) == 1, "one changed chunk is sent again");
			config.enabled = false;
			touch(sample);
			check(run(config, bobby) == 0, "nothing is sent when off");
			Pepeguesser.LOG.info("UPLOAD TEST PASSED, {} chunks", all);
		} catch (IOException | InterruptedException e) {
			throw new AssertionError(e);
		}
	}

	private static int run(Config config, Path bobby) throws InterruptedException {
		Uploader u = new Uploader(config, bobby, "TestPlayer");
		u.start();
		u.begin(0);
		for (int i = 0; i < 1200 && (config.enabled ? u.state == Uploader.State.WAITING || u.state == Uploader.State.WORKING : i < 20); i++) Thread.sleep(100);
		check(!config.enabled || u.state == Uploader.State.IDLE, "state " + u.state + " " + u.reason);
		u.interrupt();
		return u.total;
	}

	/** Moves the save time of the first stored chunk to now, as Bobby does when it rewrites one. */
	private static void touch(Path region) throws IOException, InterruptedException {
		Thread.sleep(1100);
		try (RandomAccessFile f = new RandomAccessFile(region.toFile(), "rw")) {
			int i = 0;
			while (true) {
				f.seek(i * 4L);
				if (f.readInt() != 0) break;
				i++;
			}
			f.seek(4096 + i * 4L);
			f.writeInt((int) (System.currentTimeMillis() / 1000));
		}
	}

	private static Path first(Path dir) throws IOException {
		try (Stream<Path> s = Files.walk(dir)) {
			return s.filter(p -> p.toString().endsWith(".mca")).sorted().findFirst().orElseThrow();
		}
	}

	private static void copy(Path from, Path to) throws IOException {
		try (Stream<Path> s = Files.walk(from)) {
			for (Path p : (Iterable<Path>) s::iterator) {
				Path q = to.resolve(from.relativize(p).toString());
				if (Files.isDirectory(p)) Files.createDirectories(q);
				else Files.copy(p, q);
			}
		}
	}

	private static void check(boolean ok, String what) {
		if (!ok) throw new AssertionError(what);
	}
}
