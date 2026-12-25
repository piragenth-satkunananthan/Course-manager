package dev.piragenth.coursemanager.files

import java.io.File

/**
 * The files the Student opened, in a folder Android may empty at any time. A file's id always means the same bytes, so what
 * is here needn't be fetched twice. They are named by id: a real name can be too long for the disk, or hold a path.
 */
class OpenedFiles(private val folder: File) {
    private val all get() = folder.listFiles().orEmpty().filter { it.isFile }

    fun find(name: String): File? = File(folder, name).takeIf { it.isFile }?.also { it.setLastModified(System.currentTimeMillis()) }

    /** Throws when the phone is full. */
    fun new(): File {
        folder.mkdirs()
        return File.createTempFile("new", null, folder)
    }

    /** [new] is whole now. The oldest go once there is more than [MOST], never this one. */
    fun keep(new: File, name: String): File? {
        val kept = File(folder, name)
        if (!new.renameTo(kept)) return null
        var size = all.sumOf { it.length() }
        for (old in (all - kept).sortedBy { it.lastModified() }) {
            if (size <= MOST) break
            size -= old.length()
            old.delete()
        }
        return kept
    }

    fun delete(name: String) {
        File(folder, name).delete()
    }

    /** The phone is full, and these can be fetched again. */
    fun deleteOthers(new: File) = (all - new).forEach { it.delete() }

    fun deleteAll() {
        folder.deleteRecursively()
    }

    companion object {
        const val MOST = 100L * 1024 * 1024
    }
}
