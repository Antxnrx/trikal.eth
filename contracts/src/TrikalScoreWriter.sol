// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// ENSv2 PermissionedResolver: text records are set by DNS-encoded name, and each key is its own
/// permission resource.
interface ITextResolverV2 {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
}

/// The only way the scorer can touch ENS. It writes one key, `trikal.score`, on one name, and only
/// when called by the governed account. Bloxchain decides who may call it; this contract fixes
/// which record; the ENS resolver checks that this contract holds the role for that one key.
contract TrikalScoreWriter {
    string public constant KEY = "trikal.score";
    address public immutable account;
    ITextResolverV2 public immutable resolver;
    bytes public name; // DNS-encoded

    error NotAccount();

    event ScoreWritten(string value);

    constructor(address _account, address _resolver, bytes memory _name) {
        account = _account;
        resolver = ITextResolverV2(_resolver);
        name = _name;
    }

    function setScore(string calldata value) external {
        if (msg.sender != account) revert NotAccount();
        resolver.setText(name, KEY, value);
        emit ScoreWritten(value);
    }
}
