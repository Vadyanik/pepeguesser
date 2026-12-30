package dev.vadyanik.pepeguesser;

import com.mojang.brigadier.Command;
import dev.vadyanik.pepeguesser.mixin.BiomeManagerAccessor;
import dev.vadyanik.pepeguesser.mixin.PlayerTabOverlayAccessor;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.command.v2.ClientCommands;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.network.chat.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class Pepeguesser implements ClientModInitializer {
	static final Logger LOG = LoggerFactory.getLogger("Pepeguesser");
	private static final Pattern WORLD = Pattern.compile("Мир:[^\\p{L}\\n]*([\\p{L}\\p{N} #№]+)");
	/** How long the tab list must keep saying the same thing before we believe it. */
	private static final int SETTLE = 60;

	private Config config;
	private Uploader uploader;
	private final Updates updates = new Updates();
	private boolean started;
	private ClientLevel level;
	private Component oldHeader;
	private Component oldFooter;
	private String seen;
	private int age;
	private String world;

	@Override
	public void onInitializeClient() {
		config = Config.load();
		Minecraft mc = Minecraft.getInstance();
		uploader = new Uploader(config, mc.gameDirectory.toPath().resolve(".bobby"), mc.getUser().getName());
		uploader.start();
		ClientTickEvents.END_CLIENT_TICK.register(this::tick);
		ClientCommandRegistrationCallback.EVENT.register((dispatcher, access) -> dispatcher.register(ClientCommands.literal("pepeguesser")
				.executes(c -> {
					String key = "pepeguesser.state." + uploader.state.name().toLowerCase(java.util.Locale.ROOT);
					if (config.enabled) c.getSource().sendFeedback(Component.translatable(key, uploader.reason));
					else c.getSource().sendFeedback(Component.translatable("pepeguesser.off"));
					c.getSource().sendFeedback(Component.translatable("pepeguesser.sent", uploader.total, uploader.queue));
					c.getSource().sendFeedback(Component.translatable("pepeguesser.world", world != null ? world : Component.translatable("pepeguesser.world.unknown")));
					return Command.SINGLE_SUCCESS;
				})
				.then(ClientCommands.literal("on").executes(c -> toggle(c.getSource()::sendFeedback, true)))
				.then(ClientCommands.literal("off").executes(c -> toggle(c.getSource()::sendFeedback, false)))));
	}

	private int toggle(java.util.function.Consumer<Component> say, boolean on) {
		config.enabled = on;
		config.save();
		say.accept(Component.translatable(on ? "pepeguesser.on" : "pepeguesser.off"));
		return Command.SINGLE_SUCCESS;
	}

	private void tick(Minecraft mc) {
		PlayerTabOverlayAccessor tab = (PlayerTabOverlayAccessor) mc.gui.hud.getTabList();
		if (mc.level != level) {
			level = mc.level;
			// the proxy keeps the previous world's tab list until the new one sends its own
			oldHeader = tab.pepeguesser$header();
			oldFooter = tab.pepeguesser$footer();
			seen = null;
			world = null;
			age = 0;
		}
		if (level == null || mc.player == null) return;
		Component update = updates.poll(config.server());
		if (update != null) mc.gui.hud.getChat().addClientSystemMessage(update);
		ServerData server = mc.getCurrentServer();
		if (server == null || !Uploader.isPepeLand(server.ip)) return;

		if (!started && config.enabled) {
			started = true;
			// the first time there is a full minute to read the notice and opt out
			uploader.begin(config.introShown ? 15_000 : 60_000);
			if (!config.introShown) {
				config.introShown = true;
				config.save();
				mc.gui.hud.getChat().addClientSystemMessage(Component.translatable("pepeguesser.intro", config.server));
			}
		}

		Component header = tab.pepeguesser$header();
		Component footer = tab.pepeguesser$footer();
		if (world != null || header == oldHeader && footer == oldFooter) return;
		String name = worldIn(header);
		if (name == null) name = worldIn(footer);
		if (name == null || !name.equals(seen)) {
			seen = name;
			age = 0;
		} else if (++age >= SETTLE) {
			world = name;
			String seed = Long.toString(((BiomeManagerAccessor) level.getBiomeManager()).pepeguesser$seed());
			if (config.learn(seed, level.dimension().identifier().toString(), name)) uploader.worldNamed();
		}
	}

	/** Reads "Мир: Ресурсы #1" from the tab list header or footer. */
	static String worldIn(Component text) {
		if (text == null) return null;
		Matcher m = WORLD.matcher(text.getString().replaceAll("§.", "").replace('\u00a0', ' '));
		if (!m.find()) return null;
		String name = m.group(1).replaceAll("\\s+", " ").strip();
		return name.isEmpty() || name.length() > 40 ? null : name;
	}
}
