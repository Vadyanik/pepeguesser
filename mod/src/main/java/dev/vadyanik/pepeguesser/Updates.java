package dev.vadyanik.pepeguesser;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import net.fabricmc.loader.api.FabricLoader;
import net.fabricmc.loader.api.Version;
import net.fabricmc.loader.api.VersionParsingException;
import net.minecraft.ChatFormatting;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.HoverEvent;

/** Asks the site once per launch whether a newer mod is out and says so in chat. */
final class Updates {
	static final String RELEASES = "https://github.com/Vadyanik/pepeguesser/releases/";

	private CompletableFuture<Component> check;
	/** The message that was shown, if any. */
	static volatile Component shown;

	/** Called every tick in a world. Returns the message when there is something to show, once. */
	Component poll(String server) {
		if (check == null) check = ask(server);
		if (shown != null || !check.isDone()) return null;
		shown = check.join();
		if (shown == null) shown = Component.empty();
		return shown.getString().isEmpty() ? null : shown;
	}

	private static CompletableFuture<Component> ask(String server) {
		try {
			HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
			HttpRequest request = HttpRequest.newBuilder(URI.create(server + "/api/mod")).timeout(Duration.ofSeconds(30)).header("User-Agent", "pepeguesser-mod").build();
			return http.sendAsync(request, HttpResponse.BodyHandlers.ofString()).thenApply(r -> r.statusCode() == 200 ? message(r.body(), version("pepeguesser"), version("minecraft"), server) : null).exceptionally(e -> {
				Pepeguesser.LOG.info("Could not check for updates: {}", e.toString());
				return null;
			}).whenComplete((message, e) -> http.close());
		} catch (IllegalArgumentException e) {
			return CompletableFuture.completedFuture(null);
		}
	}

	private static String version(String mod) {
		return FabricLoader.getInstance().getModContainer(mod).orElseThrow().getMetadata().getVersion().getFriendlyString();
	}

	/** Null when the installed version is current or the new one is for another Minecraft. */
	static Component message(String json, String current, String minecraft, String server) {
		try {
			JsonObject o = JsonParser.parseString(json).getAsJsonObject();
			String latest = o.get("version").getAsString();
			if (!minecraft.equals(o.get("minecraft").getAsString()) || Version.parse(latest).compareTo(Version.parse(current)) <= 0) return null;
			// only our own pages may be opened from chat, whatever the answer says
			String url = o.has("url") && o.get("url").getAsString().startsWith(RELEASES) ? o.get("url").getAsString() : server + "/pepeguesser.jar";
			Component link = Component.translatable("pepeguesser.update.link").withStyle(s -> s.withColor(ChatFormatting.GREEN).withUnderlined(true)
					.withClickEvent(new ClickEvent.OpenUrl(URI.create(url))).withHoverEvent(new HoverEvent.ShowText(Component.literal(url))));
			return Component.translatable("pepeguesser.update", current.replaceFirst("\\+.*", ""), latest.replaceFirst("\\+.*", "")).withStyle(ChatFormatting.YELLOW).append(" ").append(link);
		} catch (RuntimeException | VersionParsingException e) {
			Pepeguesser.LOG.info("Could not read the update answer: {}", e.toString());
			return null;
		}
	}
}
