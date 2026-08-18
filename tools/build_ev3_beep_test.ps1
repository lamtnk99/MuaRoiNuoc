param(
    [string]$SourceEv3 = (Join-Path $PSScriptRoot '..\output\EV3_Web_Opcode_Debug.ev3'),
    [string]$OutputEv3 = (Join-Path $PSScriptRoot '..\output\EV3_Web_OP1-OP5_Beep_Test.ev3')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

function New-GlobalRead {
    param($Id, $Variable, $ValueWire, $SequenceIn, $SequenceOut, $X)
    @"
                            <ConfigurableMethodCall Id="$Id" Bounds="$X 40 102 91" Target="X3\.Lib:GlobalGetSingle">
                                <ConfigurableMethodTerminal ConfiguredValue="$Variable">
                                    <Terminal Id="name" Direction="Input" DataType="String" Hotspot="0.5 1" Bounds="0 0 0 0" />
                                </ConfigurableMethodTerminal>
                                <ConfigurableMethodTerminal>
                                    <Terminal Id="valueOut" Direction="Output" Wire="$ValueWire" DataType="Single" Hotspot="0.5 1" Bounds="54 56 30 27" />
                                </ConfigurableMethodTerminal>
                                <Terminal Id="SequenceIn" Direction="Input" Wire="$SequenceIn" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
                                <Terminal Id="SequenceOut" Direction="Output" Wire="$SequenceOut" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="83 33 18 18" />
                            </ConfigurableMethodCall>
"@
}

function New-GlobalWrite {
    param($Id, $Variable, $ValueWire, $SequenceIn, $SequenceOut, $X)
    @"
                                <ConfigurableMethodCall Id="$Id" Bounds="$X 40 102 91" Target="X3\.Lib:GlobalSetSingle">
                                    <ConfigurableMethodTerminal ConfiguredValue="$Variable">
                                        <Terminal Id="name" Direction="Input" DataType="String" Hotspot="0.5 1" Bounds="0 0 0 0" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal ConfiguredValue="0">
                                        <Terminal Id="valueIn" Direction="Input" Wire="$ValueWire" DataType="Single" Hotspot="0.5 1" Bounds="54 56 30 27" />
                                    </ConfigurableMethodTerminal>
                                    <Terminal Id="SequenceIn" Direction="Input" Wire="$SequenceIn" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
                                    <Terminal Id="SequenceOut" Direction="Output" Wire="$SequenceOut" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="83 33 18 18" />
                                </ConfigurableMethodCall>
"@
}

function New-Send {
    param($Id, $Mailbox, $ValueWire, $SequenceIn, $SequenceOut, $X, [string]$Indent = '                            ')
    @"
$Indent<ConfigurableMethodCall Id="$Id" Bounds="$X 40 132 91" Target="SendMessageNumeric\.vix">
$Indent    <ConfigurableMethodTerminal ConfiguredValue="$Mailbox">
$Indent        <Terminal Id="Message\ Title" Direction="Input" DataType="String" Hotspot="0.5 1" Bounds="0 0 0 0" />
$Indent    </ConfigurableMethodTerminal>
$Indent    <ConfigurableMethodTerminal ConfiguredValue="">
$Indent        <Terminal Id="Receiving\ Brick\ Name" Direction="Input" DataType="String" Hotspot="0.5 1" Bounds="54 56 30 27" />
$Indent    </ConfigurableMethodTerminal>
$Indent    <ConfigurableMethodTerminal ConfiguredValue="0">
$Indent        <Terminal Id="SentMessage" Direction="Input" Wire="$ValueWire" DataType="Single" Hotspot="0.5 1" Bounds="85 56 30 27" />
$Indent    </ConfigurableMethodTerminal>
$Indent    <ConfigurableMethodTerminal ConfiguredValue="0">
$Indent        <Terminal Id="InterruptsToListenFor_16B03592_CD76_4D58_8DC3_E3C3091E327A" Direction="Input" DataType="Int32" Hotspot="0.5 1" Bounds="0 0 0 0" />
$Indent    </ConfigurableMethodTerminal>
$Indent    <Terminal Id="SequenceIn" Direction="Input" Wire="$SequenceIn" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
$Indent    <Terminal Id="SequenceOut" Direction="Output" Wire="$SequenceOut" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="114 33 18 18" />
$Indent</ConfigurableMethodCall>
"@
}

function New-Tone {
    param($Id, $SequenceIn, $SequenceOut, $X)
    @"
                                <ConfigurableMethodCall Id="$Id" Bounds="$X 40 195 91" Target="PlayTone\.vix">
                                    <ConfigurableMethodTerminal ConfiguredValue="880">
                                        <Terminal Id="Frequency" Direction="Input" DataType="Single" Hotspot="0.5 1" Bounds="54 56 30 27" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal ConfiguredValue="0.14">
                                        <Terminal Id="Duration" Direction="Input" DataType="Single" Hotspot="0.5 1" Bounds="85 56 30 27" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal ConfiguredValue="100">
                                        <Terminal Id="Volume" Direction="Input" DataType="Single" Hotspot="0.5 1" Bounds="116 56 30 27" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal ConfiguredValue="0">
                                        <Terminal Id="Play\ Type" Direction="Input" DataType="UInt16" Hotspot="0.5 1" Bounds="147 56 30 27" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal ConfiguredValue="0">
                                        <Terminal Id="Interrupt" Direction="Input" DataType="Int32" Hotspot="0.5 1" Bounds="0 0 0 0" />
                                    </ConfigurableMethodTerminal>
                                    <Terminal Id="SequenceIn" Direction="Input" Wire="$SequenceIn" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
                                    <Terminal Id="SequenceOut" Direction="Output" Wire="$SequenceOut" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="176 33 18 18" />
                                </ConfigurableMethodCall>
"@
}

function New-Gap {
    param($Id, $SequenceIn, $SequenceOut, $X)
    @"
                                <ConfigurableWaitFor Id="$Id" Bounds="$X 40 102 91" Target="TimeCompare\.vix">
                                    <ConfigurableMethodTerminal ConfiguredValue="0.08">
                                        <Terminal Id="How\ Long" Direction="Input" DataType="Single" Hotspot="0.5 1" Bounds="54 56 30 27" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal ConfiguredValue="0">
                                        <Terminal Id="Interrupt" Direction="Input" DataType="Int32" Hotspot="0.5 1" Bounds="0 0 0 0" />
                                    </ConfigurableMethodTerminal>
                                    <ConfigurableMethodTerminal>
                                        <Terminal Id="Result" Direction="Output" DataType="Boolean" Hotspot="0.5 1" Bounds="0 0 0 0" />
                                    </ConfigurableMethodTerminal>
                                    <Terminal Id="SequenceIn" Direction="Input" Wire="$SequenceIn" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
                                    <Terminal Id="SequenceOut" Direction="Output" Wire="$SequenceOut" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="83 33 18 18" />
                                </ConfigurableWaitFor>
"@
}

function New-SimpleResponseCase {
    param($CaseId, $Pattern, $Mailbox, $Y)
    $prefix = "${CaseId}_"
    $read = New-GlobalRead "${prefix}read" 'Command' "${prefix}value" "${prefix}s0" "${prefix}s1" 18
    $send = New-Send "${prefix}send" $Mailbox "${prefix}value" "${prefix}s1" "${prefix}s2" 120
    @"
                        <ConfigurableFlatCaseStructure.Case Id="$CaseId" Bounds="10 $Y 2400 160" Pattern="$Pattern">
                            <SequenceNode Id="Output" Bounds="0 71 18 18">
                                <Terminal Id="SequenceTerminal" Direction="Output" Wire="${prefix}s0" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 18 18" />
                            </SequenceNode>
                            <SequenceNode Id="Input" Bounds="2381 71 18 18">
                                <Terminal Id="SequenceTerminal" Direction="Input" Wire="${prefix}s2" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 0 18 18" />
                            </SequenceNode>
$read$send                            <Wire Id="${prefix}s0" Joints="N(Output:SequenceTerminal) N(${prefix}read:SequenceIn)" />
                            <Wire Id="${prefix}s1" Joints="N(${prefix}read:SequenceOut) N(${prefix}send:SequenceIn)" />
                            <Wire Id="${prefix}s2" Joints="N(${prefix}send:SequenceOut) N(Input:SequenceTerminal)" />
                            <Wire Id="${prefix}value" Joints="N(${prefix}read:valueOut) v(22) h(102) N(${prefix}send:SentMessage)" />
                        </ConfigurableFlatCaseStructure.Case>
"@
}

function New-AckDonePath {
    param($Prefix, [bool]$WithTone, [int]$ToneCount)
    $blocks = New-GlobalRead "${Prefix}readAck" 'Command' "${Prefix}ackValue" "${Prefix}s0" "${Prefix}s1" 18
    $blocks += New-Send "${Prefix}sendAck" 'ack' "${Prefix}ackValue" "${Prefix}s1" "${Prefix}s2" 120 '                                '
    $wires = @(
        "                                <Wire Id=`"${Prefix}s0`" Joints=`"N(Output:SequenceTerminal) N(${Prefix}readAck:SequenceIn)`" />",
        "                                <Wire Id=`"${Prefix}s1`" Joints=`"N(${Prefix}readAck:SequenceOut) N(${Prefix}sendAck:SequenceIn)`" />",
        "                                <Wire Id=`"${Prefix}ackValue`" Joints=`"N(${Prefix}readAck:valueOut) v(22) h(102) N(${Prefix}sendAck:SentMessage)`" />"
    )
    $lastSequence = "${Prefix}s2"
    $x = 252

    if ($WithTone) {
        for ($i = 1; $i -le $ToneCount; $i++) {
            $toneOut = "${Prefix}tone${i}out"
            $blocks += New-Tone "${Prefix}tone$i" $lastSequence $toneOut $x
            $previousBlock = if ($i -eq 1) { "${Prefix}sendAck" } else { "${Prefix}gap$($i-1)" }
            $wires += "                                <Wire Id=`"$lastSequence`" Joints=`"N(${previousBlock}:SequenceOut) N(${Prefix}tone${i}:SequenceIn)`" />"
            $lastSequence = $toneOut
            $x += 195
            if ($i -lt $ToneCount) {
                $gapOut = "${Prefix}gap${i}out"
                $blocks += New-Gap "${Prefix}gap$i" $lastSequence $gapOut $x
                $wires += "                                <Wire Id=`"$lastSequence`" Joints=`"N(${Prefix}tone${i}:SequenceOut) N(${Prefix}gap${i}:SequenceIn)`" />"
                $lastSequence = $gapOut
                $x += 102
            }
        }
    } else {
        $wires += "                                <Wire Id=`"${Prefix}s2`" Joints=`"N(${Prefix}sendAck:SequenceOut) N(${Prefix}readDone:SequenceIn)`" />"
    }

    $doneIn = $lastSequence
    $blocks += New-GlobalRead "${Prefix}readDone" 'Command' "${Prefix}doneValue" $doneIn "${Prefix}doneReadOut" $x
    $blocks += New-Send "${Prefix}sendDone" 'done' "${Prefix}doneValue" "${Prefix}doneReadOut" "${Prefix}finished" ($x + 102) '                                '

    if ($WithTone) {
        $previousId = if ($ToneCount -eq 1) { "${Prefix}tone1" } else { "${Prefix}tone$ToneCount" }
        $wires += "                                <Wire Id=`"$doneIn`" Joints=`"N(${previousId}:SequenceOut) N(${Prefix}readDone:SequenceIn)`" />"
    }
    $wires += "                                <Wire Id=`"${Prefix}doneReadOut`" Joints=`"N(${Prefix}readDone:SequenceOut) N(${Prefix}sendDone:SequenceIn)`" />"
    $wires += "                                <Wire Id=`"${Prefix}finished`" Joints=`"N(${Prefix}sendDone:SequenceOut) N(Input:SequenceTerminal)`" />"
    $wires += "                                <Wire Id=`"${Prefix}doneValue`" Joints=`"N(${Prefix}readDone:valueOut) v(22) h(102) N(${Prefix}sendDone:SentMessage)`" />"

    return $blocks + ($wires -join "`r`n") + "`r`n"
}

function New-ActionCase {
    param([int]$Opcode, [int]$Y)
    $p = "a${Opcode}_"
    $readLast = New-GlobalRead "${p}readLast" 'LastAction' "${p}lastValue" "${p}s0" "${p}s1" 18
    $readCurrent = New-GlobalRead "${p}readCurrent" 'Command' "${p}currentValue" "${p}s1" "${p}s2" 120
    $duplicatePath = New-AckDonePath "${p}dup_" $false 0

    $newPrefix = "${p}new_"
    $newBlocks = New-GlobalRead "${newPrefix}readStore" 'Command' "${newPrefix}storeValue" "${newPrefix}s0" "${newPrefix}s1" 18
    $newBlocks += New-GlobalWrite "${newPrefix}writeLast" 'LastAction' "${newPrefix}storeValue" "${newPrefix}s1" "${newPrefix}start" 120
    $runPrefix = "${newPrefix}run_"
    $newAction = New-AckDonePath $runPrefix $true $Opcode
    $newAction = $newAction.Replace("Wire=`"${runPrefix}s0`"", "Wire=`"${newPrefix}start`"")
    $newAction = $newAction.Replace("Id=`"${runPrefix}s0`" Joints=`"N(Output:SequenceTerminal)", "Id=`"${newPrefix}start`" Joints=`"N(${newPrefix}writeLast:SequenceOut)")
    $newBlocks += $newAction
    $newBlocks += "                                <Wire Id=`"${newPrefix}s0`" Joints=`"N(Output:SequenceTerminal) N(${newPrefix}readStore:SequenceIn)`" />`r`n"
    $newBlocks += "                                <Wire Id=`"${newPrefix}s1`" Joints=`"N(${newPrefix}readStore:SequenceOut) N(${newPrefix}writeLast:SequenceIn)`" />`r`n"
    $newBlocks += "                                <Wire Id=`"${newPrefix}storeValue`" Joints=`"N(${newPrefix}readStore:valueOut) v(22) h(102) N(${newPrefix}writeLast:valueIn)`" />`r`n"

    @"
                        <ConfigurableFlatCaseStructure.Case Id="caseAction$Opcode" Bounds="10 $Y 2400 350" Pattern="$Opcode">
                            <SequenceNode Id="Output" Bounds="0 162 18 18">
                                <Terminal Id="SequenceTerminal" Direction="Output" Wire="${p}s0" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 18 18" />
                            </SequenceNode>
                            <SequenceNode Id="Input" Bounds="2381 162 18 18">
                                <Terminal Id="SequenceTerminal" Direction="Input" Wire="${p}finished" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 0 18 18" />
                            </SequenceNode>
$readLast$readCurrent                            <ConfigurableMethodCall Id="${p}compare" Bounds="222 40 164 91" Target="Comparison_Equal\.vix">
                                <ConfigurableMethodTerminal ConfiguredValue="0">
                                    <Terminal Id="x" Direction="Input" Wire="${p}lastValue" DataType="Single" Hotspot="0.5 1" Bounds="54 56 30 27" />
                                </ConfigurableMethodTerminal>
                                <ConfigurableMethodTerminal ConfiguredValue="0">
                                    <Terminal Id="y" Direction="Input" Wire="${p}currentValue" DataType="Single" Hotspot="0.5 1" Bounds="85 56 30 27" />
                                </ConfigurableMethodTerminal>
                                <ConfigurableMethodTerminal>
                                    <Terminal Id="Result" Direction="Output" Wire="${p}isDuplicate" DataType="Boolean" Hotspot="0.5 1" Bounds="116 56 30 27" />
                                </ConfigurableMethodTerminal>
                                <Terminal Id="SequenceIn" Direction="Input" Wire="${p}s2" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
                                <Terminal Id="SequenceOut" Direction="Output" Wire="${p}s3" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="145 33 18 18" />
                            </ConfigurableMethodCall>
                            <PairedConfigurableMethodCall Id="${p}dupSelector" Bounds="386 40 85 91" Target="CaseSelector_Boolean\.vix" PairedStructure="${p}dupSwitch">
                                <ConfigurableMethodTerminal ConfiguredValue="False">
                                    <Terminal Id="Boolean" Direction="Input" Wire="${p}isDuplicate" DataType="Boolean" Hotspot="0.5 1" Bounds="54 56 30 27" />
                                </ConfigurableMethodTerminal>
                                <ConfigurableMethodTerminal>
                                    <Terminal Id="Result" Direction="Output" DataType="Boolean" Hotspot="0.5 1" Bounds="0 0 0 0" />
                                </ConfigurableMethodTerminal>
                                <Terminal Id="SequenceIn" Direction="Input" Wire="${p}s3" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 33 18 18" />
                                <Terminal Id="SequenceOut" Direction="Output" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 0 0" />
                            </PairedConfigurableMethodCall>
                            <ConfigurableFlatCaseStructure Id="${p}dupSwitch" Bounds="471 4 1900 340" DataType="Boolean" UserSelectorBounds="0 0 0 0" Default="${p}duplicate">
                                <Terminal Id="SequenceOut" Direction="Output" Wire="${p}finished" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="1882 158 18 18" />
                                <ConfigurableFlatCaseStructure.Case Id="${p}duplicate" Bounds="10 4 1880 164" Pattern="True">
                                    <SequenceNode Id="Output" Bounds="0 73 18 18">
                                        <Terminal Id="SequenceTerminal" Direction="Output" Wire="${p}dup_s0" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 18 18" />
                                    </SequenceNode>
                                    <SequenceNode Id="Input" Bounds="1861 73 18 18">
                                        <Terminal Id="SequenceTerminal" Direction="Input" Wire="${p}dup_finished" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 0 18 18" />
                                    </SequenceNode>
$duplicatePath                                </ConfigurableFlatCaseStructure.Case>
                                <ConfigurableFlatCaseStructure.Case Id="${p}new" Bounds="10 175 1880 161" Pattern="False">
                                    <SequenceNode Id="Output" Bounds="0 70 18 18">
                                        <Terminal Id="SequenceTerminal" Direction="Output" Wire="${p}new_s0" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 18 18" />
                                    </SequenceNode>
                                    <SequenceNode Id="Input" Bounds="1861 70 18 18">
                                        <Terminal Id="SequenceTerminal" Direction="Input" Wire="${p}new_run_finished" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 0 18 18" />
                                    </SequenceNode>
$newBlocks                                </ConfigurableFlatCaseStructure.Case>
                            </ConfigurableFlatCaseStructure>
                            <Wire Id="${p}s0" Joints="N(Output:SequenceTerminal) N(${p}readLast:SequenceIn)" />
                            <Wire Id="${p}s1" Joints="N(${p}readLast:SequenceOut) N(${p}readCurrent:SequenceIn)" />
                            <Wire Id="${p}s2" Joints="N(${p}readCurrent:SequenceOut) N(${p}compare:SequenceIn)" />
                            <Wire Id="${p}s3" Joints="N(${p}compare:SequenceOut) N(${p}dupSelector:SequenceIn)" />
                            <Wire Id="${p}finished" Joints="N(${p}dupSwitch:SequenceOut) N(Input:SequenceTerminal)" />
                            <Wire Id="${p}lastValue" Joints="N(${p}readLast:valueOut) v(22) h(204) N(${p}compare:x)" />
                            <Wire Id="${p}currentValue" Joints="N(${p}readCurrent:valueOut) v(22) h(102) N(${p}compare:y)" />
                            <Wire Id="${p}isDuplicate" Joints="N(${p}compare:Result) v(22) h(102) N(${p}dupSelector:Boolean)" />
                        </ConfigurableFlatCaseStructure.Case>
"@
}

function New-StopCase {
    param($Y)
    $p = 'stop_'
    $readAck = New-GlobalRead "${p}readAck" 'Command' "${p}ackValue" "${p}s0" "${p}s1" 18
    $sendAck = New-Send "${p}sendAck" 'ack' "${p}ackValue" "${p}s1" "${p}s2" 120
    $readDone = New-GlobalRead "${p}readDone" 'Command' "${p}doneValue" "${p}s2" "${p}s3" 252
    $sendDone = New-Send "${p}sendDone" 'done' "${p}doneValue" "${p}s3" "${p}s4" 354
    @"
                        <ConfigurableFlatCaseStructure.Case Id="caseStop" Bounds="10 $Y 2400 160" Pattern="99">
                            <SequenceNode Id="Output" Bounds="0 71 18 18"><Terminal Id="SequenceTerminal" Direction="Output" Wire="${p}s0" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 18 18" /></SequenceNode>
                            <SequenceNode Id="Input" Bounds="2381 71 18 18"><Terminal Id="SequenceTerminal" Direction="Input" Wire="${p}s4" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 0 18 18" /></SequenceNode>
$readAck$sendAck$readDone$sendDone                            <Wire Id="${p}s0" Joints="N(Output:SequenceTerminal) N(${p}readAck:SequenceIn)" />
                            <Wire Id="${p}s1" Joints="N(${p}readAck:SequenceOut) N(${p}sendAck:SequenceIn)" />
                            <Wire Id="${p}s2" Joints="N(${p}sendAck:SequenceOut) N(${p}readDone:SequenceIn)" />
                            <Wire Id="${p}s3" Joints="N(${p}readDone:SequenceOut) N(${p}sendDone:SequenceIn)" />
                            <Wire Id="${p}s4" Joints="N(${p}sendDone:SequenceOut) N(Input:SequenceTerminal)" />
                            <Wire Id="${p}ackValue" Joints="N(${p}readAck:valueOut) v(22) h(102) N(${p}sendAck:SentMessage)" />
                            <Wire Id="${p}doneValue" Joints="N(${p}readDone:valueOut) v(22) h(102) N(${p}sendDone:SentMessage)" />
                        </ConfigurableFlatCaseStructure.Case>
"@
}

function New-LinearActionCase {
    param([int]$Opcode, [int]$Y)
    $p = "linear${Opcode}_"
    $blocks = New-GlobalRead "${p}readAck" 'Command' "${p}ackValue" "${p}s0" "${p}s1" 18
    $blocks += New-Send "${p}sendAck" 'ack' "${p}ackValue" "${p}s1" "${p}s2" 120
    $wires = @(
        "                            <Wire Id=`"${p}s0`" Joints=`"N(Output:SequenceTerminal) N(${p}readAck:SequenceIn)`" />",
        "                            <Wire Id=`"${p}s1`" Joints=`"N(${p}readAck:SequenceOut) N(${p}sendAck:SequenceIn)`" />",
        "                            <Wire Id=`"${p}ackValue`" Joints=`"N(${p}readAck:valueOut) v(22) h(102) N(${p}sendAck:SentMessage)`" />"
    )
    $lastSequence = "${p}s2"
    $previousBlock = "${p}sendAck"
    $x = 252

    for ($i = 1; $i -le $Opcode; $i++) {
        $toneOut = "${p}tone${i}out"
        $blocks += New-Tone "${p}tone$i" $lastSequence $toneOut $x
        $wires += "                            <Wire Id=`"$lastSequence`" Joints=`"N(${previousBlock}:SequenceOut) N(${p}tone${i}:SequenceIn)`" />"
        $lastSequence = $toneOut
        $previousBlock = "${p}tone$i"
        $x += 195
        if ($i -lt $Opcode) {
            $gapOut = "${p}gap${i}out"
            $blocks += New-Gap "${p}gap$i" $lastSequence $gapOut $x
            $wires += "                            <Wire Id=`"$lastSequence`" Joints=`"N(${previousBlock}:SequenceOut) N(${p}gap${i}:SequenceIn)`" />"
            $lastSequence = $gapOut
            $previousBlock = "${p}gap$i"
            $x += 102
        }
    }

    # Leave enough time for the next 500 ms heartbeat to replace cmd before
    # returning to the mailbox wait. This avoids replaying an action when EV3-G
    # has queued more than one mailbox-update event for the same current value.
    $guardOut = "${p}guardOut"
    $guard = New-Gap "${p}guard" $lastSequence $guardOut $x
    $blocks += $guard.Replace('ConfiguredValue="0.08"', 'ConfiguredValue="0.55"')
    $wires += "                            <Wire Id=`"$lastSequence`" Joints=`"N(${previousBlock}:SequenceOut) N(${p}guard:SequenceIn)`" />"
    $x += 102

    $blocks += New-GlobalRead "${p}readDone" 'Command' "${p}doneValue" $guardOut "${p}doneReadOut" $x
    $blocks += New-Send "${p}sendDone" 'done' "${p}doneValue" "${p}doneReadOut" "${p}finished" ($x + 102)
    $wires += "                            <Wire Id=`"$guardOut`" Joints=`"N(${p}guard:SequenceOut) N(${p}readDone:SequenceIn)`" />"
    $wires += "                            <Wire Id=`"${p}doneReadOut`" Joints=`"N(${p}readDone:SequenceOut) N(${p}sendDone:SequenceIn)`" />"
    $wires += "                            <Wire Id=`"${p}finished`" Joints=`"N(${p}sendDone:SequenceOut) N(Input:SequenceTerminal)`" />"
    $wires += "                            <Wire Id=`"${p}doneValue`" Joints=`"N(${p}readDone:valueOut) v(22) h(102) N(${p}sendDone:SentMessage)`" />"

    @"
                        <ConfigurableFlatCaseStructure.Case Id="caseAction$Opcode" Bounds="10 $Y 2400 160" Pattern="$Opcode">
                            <SequenceNode Id="Output" Bounds="0 71 18 18">
                                <Terminal Id="SequenceTerminal" Direction="Output" Wire="${p}s0" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="0 0 18 18" />
                            </SequenceNode>
                            <SequenceNode Id="Input" Bounds="2381 71 18 18">
                                <Terminal Id="SequenceTerminal" Direction="Input" Wire="${p}finished" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="0 0.5" Bounds="0 0 18 18" />
                            </SequenceNode>
$blocks$($wires -join "`r`n")
                        </ConfigurableFlatCaseStructure.Case>
"@
}

$sourcePath = (Resolve-Path -LiteralPath $SourceEv3).Path
$outputPath = [IO.Path]::GetFullPath($OutputEv3)
$workspacePath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $outputPath.StartsWith($workspacePath, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Output must stay inside the workspace: $outputPath"
}

$buildPath = Join-Path $workspacePath 'tmp\ev3-beep-test-build'
if (Test-Path -LiteralPath $buildPath) {
    $resolvedBuild = (Resolve-Path -LiteralPath $buildPath).Path
    if (-not $resolvedBuild.StartsWith((Join-Path $workspacePath 'tmp'), [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unsafe build path: $resolvedBuild"
    }
    Remove-Item -LiteralPath $resolvedBuild -Recurse -Force
}
[IO.Compression.ZipFile]::ExtractToDirectory($sourcePath, $buildPath)

$programPath = Join-Path $buildPath 'station.ev3p'
$xml = Get-Content -LiteralPath $programPath -Raw

$xml = [regex]::Replace($xml, '\s*<ConfigurableMethodCall Id="nToneReceived".*?</ConfigurableMethodCall>', '', 'Singleline')
$xml = [regex]::Replace($xml, '\s*<ConfigurableMethodCall Id="nSendDebug".*?</ConfigurableMethodCall>', '', 'Singleline')
$xml = $xml.Replace('Wire="wSeqToneReceived" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="114 33 18 18"', 'Wire="wSeq1" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="114 33 18 18"')
$xml = $xml.Replace('Wire="wSeqDebug" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="145 33 18 18"', 'Wire="wSeq8" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="145 33 18 18"')
$xml = [regex]::Replace($xml, '\s*<Wire Id="wSeqToneReceived".*?/>', '')
$xml = $xml.Replace('<Wire Id="wSeq1" Joints="N(nToneReceived:SequenceOut) N(nStoreCommand:SequenceIn)" />', '<Wire Id="wSeq1" Joints="N(nWaitCmd:SequenceOut) N(nStoreCommand:SequenceIn)" />')
$xml = [regex]::Replace($xml, '\s*<Wire Id="wSeqDebug".*?/>', '')
$xml = $xml.Replace('<Wire Id="wSeq8" Joints="N(nSendDebug:SequenceOut) v(-121) N(nSwitchSelector:SequenceIn)" />', '<Wire Id="wSeq8" Joints="N(nSubtract:SequenceOut) N(nSwitchSelector:SequenceIn)" />')
$xml = $xml.Replace('<Wire Id="wOpcode" Joints="N(nSubtract:Result) v(22) h(102) N(nSwitchSelector:Number) B(0) v(143) h(102) N(nSendDebug:SentMessage)" />', '<Wire Id="wOpcode" Joints="N(nSubtract:Result) v(22) h(102) N(nSwitchSelector:Number)" />')

$cases = @()
$cases += New-SimpleResponseCase 'caseDefault' 0 'error' 4
$cases += New-SimpleResponseCase 'caseHello' 90 'ready' 171
$cases += New-SimpleResponseCase 'caseHeartbeat' 91 'ack' 338
$cases += New-StopCase 505
for ($opcode = 1; $opcode -le 5; $opcode++) {
    $cases += New-LinearActionCase $opcode (672 + (($opcode - 1) * 167))
}

$switch = @"
                    <ConfigurableFlatCaseStructure Id="nSwitch" Bounds="1194 14 2420 1520" DataType="Int32" UserSelectorBounds="0 0 0 0" Default="caseDefault" PairedConfigurableMethodCall="nSwitchSelector">
                        <Terminal Id="SequenceOut" Direction="Output" Wire="wSeq9" DataType="NationalInstruments:SourceModel:DataTypes:X3SequenceWireDataType" Hotspot="1 0.5" Bounds="2402 748 18 18" />
$($cases -join '')                    </ConfigurableFlatCaseStructure>
"@
$xml = [regex]::Replace($xml, '<ConfigurableFlatCaseStructure Id="nSwitch".*?</ConfigurableFlatCaseStructure>', [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $switch }, 'Singleline')
$xml = $xml.Replace('Bounds="89 14 1587 482"', 'Bounds="89 14 3700 1580"')
$xml = $xml.Replace('Bounds="1587 232 18 18"', 'Bounds="3682 774 18 18"')
$xml = $xml.Replace('Bounds="1496 189 73 91"', 'Bounds="3614 729 73 91"')

[xml]$parsed = $xml
$requiredPatterns = @('1', '2', '3', '4', '5', '90', '91', '99')
foreach ($pattern in $requiredPatterns) {
    if (-not $parsed.SelectSingleNode("//*[local-name()='ConfigurableFlatCaseStructure.Case' and @Pattern='$pattern']")) {
        throw "Missing numeric case $pattern"
    }
}
foreach ($mailbox in @('ready', 'ack', 'done')) {
    if (-not $parsed.SelectSingleNode("//*[local-name()='ConfigurableMethodTerminal' and @ConfiguredValue='$mailbox']")) {
        throw "Missing response mailbox $mailbox"
    }
}

[IO.File]::WriteAllText($programPath, $xml, (New-Object Text.UTF8Encoding($false)))
[IO.File]::WriteAllText((Join-Path $buildPath '___ProjectTitle'), 'EV3 Web OP1-OP5 Simple', (New-Object Text.UTF8Encoding($false)))
if (Test-Path -LiteralPath $outputPath) { Remove-Item -LiteralPath $outputPath -Force }
[IO.Compression.ZipFile]::CreateFromDirectory($buildPath, $outputPath, [IO.Compression.CompressionLevel]::Optimal, $false)

$hash = Get-FileHash -LiteralPath $outputPath -Algorithm SHA256
[pscustomobject]@{
    Path = $outputPath
    Length = (Get-Item -LiteralPath $outputPath).Length
    SHA256 = $hash.Hash
}
