package dev.vadyanik.pepeguesser;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.file.Path;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.world.level.chunk.storage.RegionFileVersion;

/** Read-only look into a region file that Bobby may be writing at the same moment. */
final class Region implements AutoCloseable {
	private final RandomAccessFile file;
	private final int[] offsets = new int[1024];
	final int[] times = new int[1024];

	Region(Path path) throws IOException {
		file = new RandomAccessFile(path.toFile(), "r");
		try {
			if (file.length() < 8192) return;
			byte[] head = new byte[8192];
			file.readFully(head);
			ByteBuffer b = ByteBuffer.wrap(head);
			for (int i = 0; i < 1024; i++) offsets[i] = b.getInt();
			for (int i = 0; i < 1024; i++) times[i] = b.getInt();
			for (int i = 0; i < 1024; i++) if (offsets[i] == 0) times[i] = 0;
		} catch (IOException e) {
			file.close();
			throw e;
		}
	}

	/** Uncompressed NBT without block entities, or null if the chunk is unreadable right now. */
	byte[] chunk(int index, int x, int z) {
		try {
			long at = (long) (offsets[index] >>> 8) * 4096;
			int space = (offsets[index] & 255) * 4096;
			file.seek(at);
			int length = file.readInt();
			int type = file.readUnsignedByte();
			// 128 marks a chunk stored in a separate file: too big for a normal chunk, skip it
			if (length <= 1 || length + 4 > space || (type & 128) != 0) return null;
			RegionFileVersion version = RegionFileVersion.fromId(type);
			if (version == null) return null;
			byte[] data = new byte[length - 1];
			file.readFully(data);
			CompoundTag tag;
			try (DataInputStream in = new DataInputStream(new BufferedInputStream(version.wrap(new ByteArrayInputStream(data))))) {
				tag = NbtIo.read(in, NbtAccounter.create(64L << 20));
			}
			// Bobby may have moved the chunk between our reads
			if (tag.getIntOr("xPos", Integer.MIN_VALUE) != x || tag.getIntOr("zPos", Integer.MIN_VALUE) != z) return null;
			// signs, heads and containers are other people's business
			tag.remove("block_entities");
			tag.remove("Heightmaps");
			ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 16);
			NbtIo.write(tag, new DataOutputStream(out));
			return out.toByteArray();
		} catch (Exception e) {
			return null;
		}
	}

	@Override
	public void close() throws IOException {
		file.close();
	}
}
