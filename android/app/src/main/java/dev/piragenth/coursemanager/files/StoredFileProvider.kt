package dev.piragenth.coursemanager.files

import androidx.core.content.FileProvider
import dev.piragenth.coursemanager.R

/** Gives a viewer the one file it was started with, to read. Google advises a class of our own: some phones crash on [FileProvider] itself. */
class StoredFileProvider : FileProvider(R.xml.shared_files)
