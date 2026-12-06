package ai.learnharness.android

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import java.io.File

/**
 * Attachments on Android. The desktop app never uploads a file: the message
 * carries its path and the agent reads it from disk. Android pickers hand out
 * content URIs, not paths, so picked items are copied into the app's
 * Attachments folder (inside the server's home directory, the root of the
 * agent's read-only file tools) and that copy's path goes into the message.
 */
object Attachments {
	private const val MAX_TREE_FILES = 2000

	/** Copies each picked document; returns the absolute paths of the copies. */
	fun importFiles(context: Context, uris: List<Uri>): List<String> {
		val directory = ServerRuntime.attachmentsDirectory(context).apply { mkdirs() }
		return uris.map { uri -> copyDocument(context, uri, uniqueTarget(directory, displayName(context, uri))).path }
	}

	/** Copies a picked folder recursively; returns the copy's absolute path. */
	fun importFolder(context: Context, tree: Uri): String {
		val directory = ServerRuntime.attachmentsDirectory(context).apply { mkdirs() }
		val rootId = DocumentsContract.getTreeDocumentId(tree)
		val rootUri = DocumentsContract.buildDocumentUriUsingTree(tree, rootId)
		val target = uniqueTarget(directory, displayName(context, rootUri).ifBlank { "Folder" })
		val budget = intArrayOf(MAX_TREE_FILES)
		copyTree(context, tree, rootId, target, budget)
		return target.path
	}

	/** Reads a picked folder's files for notes import (name, path relative to
	 * the picked folder's parent, MIME type, bytes). */
	fun readFolder(context: Context, tree: Uri, maxFileBytes: Long): List<PickedFile> {
		val rootId = DocumentsContract.getTreeDocumentId(tree)
		val rootName = displayName(context, DocumentsContract.buildDocumentUriUsingTree(tree, rootId)).ifBlank { "Folder" }
		val out = ArrayList<PickedFile>()
		val walk = ArrayDeque(listOf(rootId to rootName))
		while (walk.isNotEmpty() && out.size < MAX_TREE_FILES) {
			val (documentId, path) = walk.removeFirst()
			for (child in children(context, tree, documentId)) {
				val childPath = "$path/${safeName(child.name)}"
				if (child.isDirectory) {
					walk.addLast(child.id to childPath)
				} else if (child.size <= maxFileBytes) {
					val uri = DocumentsContract.buildDocumentUriUsingTree(tree, child.id)
					val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
					out.add(PickedFile(safeName(child.name), childPath, child.mime, bytes))
				}
				if (out.size >= MAX_TREE_FILES) break
			}
		}
		return out
	}

	class PickedFile(val name: String, val relativePath: String, val mime: String, val bytes: ByteArray)

	private class Child(val id: String, val name: String, val mime: String, val size: Long) {
		val isDirectory get() = mime == DocumentsContract.Document.MIME_TYPE_DIR
	}

	private fun children(context: Context, tree: Uri, documentId: String): List<Child> {
		val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, documentId)
		val columns = arrayOf(
			DocumentsContract.Document.COLUMN_DOCUMENT_ID,
			DocumentsContract.Document.COLUMN_DISPLAY_NAME,
			DocumentsContract.Document.COLUMN_MIME_TYPE,
			DocumentsContract.Document.COLUMN_SIZE,
		)
		val out = ArrayList<Child>()
		context.contentResolver.query(uri, columns, null, null, null)?.use { cursor ->
			while (cursor.moveToNext()) {
				out.add(Child(cursor.getString(0), cursor.getString(1) ?: "file", cursor.getString(2) ?: "application/octet-stream", if (cursor.isNull(3)) 0 else cursor.getLong(3)))
			}
		}
		return out.sortedBy { it.name }
	}

	private fun copyTree(context: Context, tree: Uri, documentId: String, target: File, budget: IntArray) {
		target.mkdirs()
		for (child in children(context, tree, documentId)) {
			if (budget[0] <= 0) return
			val out = File(target, safeName(child.name))
			if (child.isDirectory) {
				copyTree(context, tree, child.id, out, budget)
			} else {
				budget[0]--
				copyDocument(context, DocumentsContract.buildDocumentUriUsingTree(tree, child.id), out)
			}
		}
	}

	private fun copyDocument(context: Context, uri: Uri, target: File): File {
		val input = context.contentResolver.openInputStream(uri) ?: throw IllegalStateException("Could not open ${target.name}.")
		input.use { source -> target.outputStream().use { source.copyTo(it, 1 shl 16) } }
		return target
	}

	private fun displayName(context: Context, uri: Uri): String {
		context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
			if (cursor.moveToFirst() && !cursor.isNull(0)) return safeName(cursor.getString(0))
		}
		return safeName(uri.lastPathSegment?.substringAfterLast('/') ?: "file")
	}

	/** A single path segment: no separators, no traversal, no control characters. */
	fun safeName(raw: String): String {
		val cleaned = raw.replace(Regex("[/\\\\\\u0000-\\u001f]"), "_").trim().trimStart('.')
		return cleaned.ifBlank { "file" }.take(180)
	}

	/** "notes.pdf" → "notes (2).pdf" when the name is taken. */
	private fun uniqueTarget(directory: File, name: String): File {
		var candidate = File(directory, name)
		val stem = name.substringBeforeLast('.', name)
		val extension = if (name.contains('.')) ".${name.substringAfterLast('.')}" else ""
		var counter = 2
		while (candidate.exists()) candidate = File(directory, "$stem (${counter++})$extension")
		return candidate
	}
}
